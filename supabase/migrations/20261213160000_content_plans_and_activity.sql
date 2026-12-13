-- FocusQuest week 6: versioned content with a review trail, daily plans, and a transactional,
-- idempotent record_activity (plan sections 10, 15.2, 15.3, 15.4 and 15.8).
--
-- Content rules:
--   * A content version never changes once submitted; a correction is a new version.
--   * A version is approved only when all four stages (clinical, safety, language, accessibility)
--     have an approving review from a staff member holding that stage's role, who did not submit it.
--   * Reviews are append-only. No client, including a parent or an admin, can approve directly.
--   * Only an approved version can be published; at most one version of an item is published.
--     Rollback means publishing an earlier approved version.
--   * Only approved, published versions can be assigned to a child.
-- Activity rules:
--   * Only the child's linked device records activity, and only for that child's assignments.
--   * A repeated event id returns the earlier result. One completion counts per assignment, so two
--     devices finishing the same mission earn coins once. A duplicate is never an error for the child.

-- ---------------------------------------------------------------------------------------------
-- Staff roles (table from week 2; never writable by a client).
-- ---------------------------------------------------------------------------------------------
create function private.has_staff_role(p_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_adult() and exists (
    select 1 from public.staff_roles s where s.user_id = auth.uid() and s.role = p_role
  )
$$;

create function private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_adult() and exists (select 1 from public.staff_roles s where s.user_id = auth.uid())
$$;

-- Lets the app decide whether to show the review screen. Empty for everyone else.
create function public.my_staff_roles()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(s.role order by s.role), '{}')
    from public.staff_roles s
   where private.is_adult() and s.user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------------------------
-- Content shape. Must match src/content/schema.ts; a database test feeds both the same samples.
--   { "title": {"en", "ml"}, "steps": [{"en", "ml"}, ... 1 to 8], "ageBands": ["5-6" | "7-8" | "9-10"],
--     "coins": 0..50 (missions only, required) }
-- ---------------------------------------------------------------------------------------------
create function private.bilingual(v jsonb, max_len integer)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(v) is distinct from 'object' then
    return false;
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(v) k) is distinct from array['en', 'ml'] then
    return false;
  end if;
  if jsonb_typeof(v -> 'en') <> 'string' or jsonb_typeof(v -> 'ml') <> 'string' then
    return false;
  end if;
  return char_length(btrim(v ->> 'en')) between 1 and max_len
     and char_length(btrim(v ->> 'ml')) between 1 and max_len;
end
$$;

create function private.valid_content(p_kind text, c jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  allowed text[] := case when p_kind = 'mission'
                         then array['title', 'steps', 'ageBands', 'coins']
                         else array['title', 'steps', 'ageBands'] end;
  step jsonb;
begin
  if jsonb_typeof(c) is distinct from 'object' then
    return false;
  end if;
  if exists (select 1 from jsonb_object_keys(c) k where not (k = any (allowed))) then
    return false;
  end if;
  if not private.bilingual(c -> 'title', 80) then
    return false;
  end if;
  if jsonb_typeof(c -> 'steps') is distinct from 'array' or jsonb_array_length(c -> 'steps') not between 1 and 8 then
    return false;
  end if;
  for step in select value from jsonb_array_elements(c -> 'steps') loop
    if not private.bilingual(step, 200) then
      return false;
    end if;
  end loop;
  if jsonb_typeof(c -> 'ageBands') is distinct from 'array' or jsonb_array_length(c -> 'ageBands') = 0 then
    return false;
  end if;
  if exists (select 1 from jsonb_array_elements(c -> 'ageBands') b
              where jsonb_typeof(b) <> 'string' or (b #>> '{}') not in ('5-6', '7-8', '9-10')) then
    return false;
  end if;
  if p_kind = 'mission' then
    if jsonb_typeof(c -> 'coins') is distinct from 'number' or (c ->> 'coins') !~ '^[0-9]{1,2}$'
       or (c ->> 'coins')::integer > 50 then
      return false;
    end if;
  end if;
  return true;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Content versions and their reviews.
-- ---------------------------------------------------------------------------------------------
create table public.intervention_versions (
  id uuid primary key default gen_random_uuid(),
  intervention_id text not null check (intervention_id ~ '^[A-Z][A-Z0-9_]{2,63}$'),
  version integer not null check (version > 0),
  kind text not null check (kind in ('mission', 'demonstration', 'routine', 'lesson')),
  content jsonb not null check (private.valid_content(kind, content)),
  status text not null default 'in_review' check (status in ('in_review', 'approved', 'changes_requested')),
  is_published boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  unique (intervention_id, version),
  check (not is_published or status = 'approved'),
  check ((status = 'approved') = (approved_at is not null))
);
create unique index intervention_versions_one_published_idx
  on public.intervention_versions (intervention_id) where is_published;

-- Content and identity are frozen; status only moves forward out of review; nothing is deleted.
create function private.guard_intervention_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Content versions are kept' using errcode = '42501';
  end if;
  if new.id <> old.id or new.intervention_id <> old.intervention_id or new.version <> old.version
     or new.kind <> old.kind or new.content <> old.content
     or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
    raise exception 'A content version cannot be changed; submit a new version' using errcode = '42501';
  end if;
  if new.status <> old.status and old.status <> 'in_review' then
    raise exception 'This version has already been decided' using errcode = '55000';
  end if;
  return new;
end
$$;

create trigger intervention_versions_guard before update or delete on public.intervention_versions
  for each row execute function private.guard_intervention_version();

create table public.content_reviews (
  id bigint generated always as identity primary key,
  version_id uuid not null references public.intervention_versions (id),
  stage text not null check (stage in ('clinical', 'safety', 'language', 'accessibility')),
  -- No foreign key: the trail outlives a reviewer's account, like audit_logs.
  reviewer_id uuid not null,
  decision text not null check (decision in ('approved', 'changes_requested')),
  created_at timestamptz not null default now()
);
create index content_reviews_version_idx on public.content_reviews (version_id);

create function private.append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'This record is append-only' using errcode = '42501';
end
$$;

create trigger content_reviews_append_only before update or delete on public.content_reviews
  for each row execute function private.append_only();

revoke all on public.intervention_versions, public.content_reviews from anon, authenticated;
-- created_by stays hidden from families.
grant select (id, intervention_id, version, kind, content, status, is_published, created_at, approved_at)
  on public.intervention_versions to authenticated;
alter table public.intervention_versions enable row level security;
alter table public.content_reviews enable row level security;
-- content_reviews: no client privileges; staff read the trail through content_review_queue().

-- ---------------------------------------------------------------------------------------------
-- Daily plans and assignments.
-- ---------------------------------------------------------------------------------------------
create table public.daily_plans (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.child_profiles (id) on delete cascade,
  local_date date not null,
  revision integer not null check (revision > 0),
  is_current boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (child_id, local_date, revision),
  unique (id, child_id)
);
create unique index daily_plans_one_current_idx on public.daily_plans (child_id, local_date) where is_current;

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  child_id uuid not null,
  intervention_version_id uuid not null references public.intervention_versions (id),
  position smallint not null check (position between 1 and 6),
  -- The child always matches the plan's child.
  foreign key (plan_id, child_id) references public.daily_plans (id, child_id) on delete cascade,
  unique (plan_id, position),
  unique (id, child_id)
);
create index assignments_child_idx on public.assignments (child_id);

revoke all on public.daily_plans, public.assignments from anon, authenticated;
grant select (id, child_id, local_date, revision, is_current, created_at) on public.daily_plans to authenticated;
grant select on public.assignments to authenticated;
alter table public.daily_plans enable row level security;
alter table public.assignments enable row level security;

create policy "guardians and the child's device read plans" on public.daily_plans
  for select to authenticated using (private.is_guardian(child_id) or child_id = private.device_child());
create policy "guardians and the child's device read assignments" on public.assignments
  for select to authenticated using (private.is_guardian(child_id) or child_id = private.device_child());

create policy "staff read all content" on public.intervention_versions
  for select to authenticated using (private.is_staff());
-- Families see what is published, plus older approved versions still assigned to their child, so an
-- assigned activity stays exactly as it was approved.
create policy "families read published or assigned content" on public.intervention_versions
  for select to authenticated using (
    status = 'approved' and (
      is_published
      or exists (select 1 from public.assignments a where a.intervention_version_id = intervention_versions.id)
    )
  );

-- Today's date where the family lives: the owner's time zone, with a safe fallback.
create function private.family_today(target_child uuid)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  tz text;
begin
  select p.timezone into tz
    from public.parent_child_access a
    join public.parent_profiles p on p.id = a.parent_id
   where a.child_id = target_child and a.role = 'owner';
  begin
    return (now() at time zone coalesce(tz, 'Asia/Kolkata'))::date;
  exception when others then
    return (now() at time zone 'Asia/Kolkata')::date;
  end;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Activity events and the coin ledger.
-- ---------------------------------------------------------------------------------------------
create table public.activity_events (
  -- Generated on the device, so a retried upload is recognised (plan 15.3).
  event_id uuid primary key,
  child_id uuid not null,
  assignment_id uuid not null,
  event_type text not null check (event_type in ('started', 'paused', 'skipped', 'completed')),
  client_time timestamptz not null,
  server_time timestamptz not null default now(),
  foreign key (assignment_id, child_id) references public.assignments (id, child_id) on delete cascade
);
-- The logical completion: one per assignment, whichever device sends it first.
create unique index activity_events_one_completion_idx
  on public.activity_events (assignment_id) where event_type = 'completed';
create index activity_events_child_time_idx on public.activity_events (child_id, server_time desc);

create table public.coin_ledger (
  id bigint generated always as identity primary key,
  child_id uuid not null references public.child_profiles (id) on delete cascade,
  logical_key text not null check (logical_key ~ '^[a-z_]{1,32}:[0-9a-f-]{36}$'),
  amount integer not null check (amount <> 0 and amount between -1000 and 1000),
  reason_code text not null check (reason_code in ('mission_completed')),
  server_time timestamptz not null default now(),
  unique (child_id, logical_key)
);

-- Append-only, and the balance (the sum) never goes below zero. Rows go only when the child does.
create function private.guard_coin_ledger()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'The coin ledger is append-only' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    if exists (select 1 from public.child_profiles c where c.id = old.child_id) then
      raise exception 'The coin ledger is append-only' using errcode = '42501';
    end if;
    return old;
  end if;
  if new.amount < 0 and
     (select coalesce(sum(l.amount), 0) from public.coin_ledger l where l.child_id = new.child_id) + new.amount < 0 then
    raise exception 'Not enough coins' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger coin_ledger_guard before insert or update or delete on public.coin_ledger
  for each row execute function private.guard_coin_ledger();

revoke all on public.activity_events, public.coin_ledger from anon, authenticated;
grant select on public.activity_events to authenticated;
grant select (child_id, amount, reason_code, server_time) on public.coin_ledger to authenticated;
alter table public.activity_events enable row level security;
alter table public.coin_ledger enable row level security;

create policy "guardians and the child's device read activity" on public.activity_events
  for select to authenticated using (private.is_guardian(child_id) or child_id = private.device_child());
create policy "guardians and the child's device read coins" on public.coin_ledger
  for select to authenticated using (private.is_guardian(child_id) or child_id = private.device_child());

-- ---------------------------------------------------------------------------------------------
-- Content operations (staff).
-- ---------------------------------------------------------------------------------------------
create function public.submit_content_version(p_intervention text, p_kind text, p_content jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  earlier_kind text;
  next_version integer;
  new_id uuid;
begin
  if not private.has_staff_role('admin') then
    raise exception 'Only a content admin can submit content' using errcode = '42501';
  end if;
  if not private.signed_in_within(3600) then
    raise exception 'Sign in again first' using errcode = 'P0005';
  end if;
  select v.kind, max(v.version) over () into earlier_kind, next_version
    from public.intervention_versions v where v.intervention_id = p_intervention limit 1;
  if earlier_kind is not null and earlier_kind <> p_kind then
    raise exception 'An item keeps its kind across versions' using errcode = '22023';
  end if;
  -- Check constraints validate the id, kind and content shape.
  insert into public.intervention_versions (intervention_id, version, kind, content, created_by)
    values (p_intervention, coalesce(next_version, 0) + 1, p_kind, p_content, auth.uid())
    returning id into new_id;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'content.submit', 'intervention_version', new_id);
  return new_id;
end
$$;

-- Records one stage's decision and returns the version's status afterwards.
create function public.record_content_review(p_version uuid, p_stage text, p_decision text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  needed_role text := case p_stage
    when 'clinical' then 'clinical_reviewer'
    when 'safety' then 'safety_reviewer'
    when 'language' then 'language_reviewer'
    when 'accessibility' then 'accessibility_reviewer'
  end;
  v_status text;
  v_author uuid;
  new_status text;
begin
  if needed_role is null then
    raise exception 'Unknown review stage' using errcode = '22023';
  end if;
  if not private.has_staff_role(needed_role) then
    raise exception 'You do not review this stage' using errcode = '42501';
  end if;
  if not private.signed_in_within(3600) then
    raise exception 'Sign in again first' using errcode = 'P0005';
  end if;
  select v.status, v.created_by into v_status, v_author
    from public.intervention_versions v where v.id = p_version for update;
  if not found then
    raise exception 'No such content version' using errcode = '22023';
  end if;
  if v_author = auth.uid() then
    raise exception 'Nobody reviews content they submitted' using errcode = '42501';
  end if;
  if v_status <> 'in_review' then
    raise exception 'This version has already been decided' using errcode = '55000';
  end if;
  if exists (select 1 from public.content_reviews r
              where r.version_id = p_version and r.stage = p_stage and r.decision = 'approved') then
    raise exception 'This stage is already approved' using errcode = '55000';
  end if;

  insert into public.content_reviews (version_id, stage, reviewer_id, decision)
    values (p_version, p_stage, auth.uid(), p_decision);

  new_status := case
    when p_decision = 'changes_requested' then 'changes_requested'
    when (select count(distinct r.stage) from public.content_reviews r
           where r.version_id = p_version and r.decision = 'approved') = 4 then 'approved'
    else 'in_review'
  end;
  if new_status <> 'in_review' then
    update public.intervention_versions
       set status = new_status, approved_at = case when new_status = 'approved' then now() end
     where id = p_version;
  end if;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'content.review', 'intervention_version', p_version);
  return new_status;
end
$$;

-- Publishes an approved version, replacing whichever version of the item was published (rollback is
-- publishing an earlier one).
create function public.publish_content_version(p_version uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item text;
begin
  if not private.has_staff_role('admin') then
    raise exception 'Only a content admin can publish' using errcode = '42501';
  end if;
  if not private.signed_in_within(3600) then
    raise exception 'Sign in again first' using errcode = 'P0005';
  end if;
  select v.intervention_id into item from public.intervention_versions v
   where v.id = p_version and v.status = 'approved' for update;
  if item is null then
    raise exception 'Only an approved version can be published' using errcode = '55000';
  end if;
  update public.intervention_versions set is_published = false
   where intervention_id = item and is_published and id <> p_version;
  update public.intervention_versions set is_published = true where id = p_version;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'content.publish', 'intervention_version', p_version);
end
$$;

-- Takes an item out of use. Assignments already made keep their version.
create function public.unpublish_content(p_intervention text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  was uuid;
begin
  if not private.has_staff_role('admin') then
    raise exception 'Only a content admin can unpublish' using errcode = '42501';
  end if;
  if not private.signed_in_within(3600) then
    raise exception 'Sign in again first' using errcode = 'P0005';
  end if;
  update public.intervention_versions set is_published = false
   where intervention_id = p_intervention and is_published
   returning id into was;
  if was is not null then
    insert into public.audit_logs (actor_id, action, resource_type, resource_id)
      values (auth.uid(), 'content.unpublish', 'intervention_version', was);
  end if;
end
$$;

-- Everything a reviewer needs, with the review trail. Empty for anyone who is not staff.
create function public.content_review_queue()
returns table (
  id uuid, intervention_id text, version integer, kind text, content jsonb, status text,
  is_published boolean, created_at timestamptz, mine boolean, reviews jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.intervention_id, v.version, v.kind, v.content, v.status, v.is_published, v.created_at,
         coalesce(v.created_by = auth.uid(), false),
         coalesce((select jsonb_agg(jsonb_build_object(
                     'stage', r.stage, 'decision', r.decision, 'at', r.created_at,
                     'mine', r.reviewer_id = auth.uid()) order by r.id)
                     from public.content_reviews r where r.version_id = v.id), '[]'::jsonb)
    from public.intervention_versions v
   where private.is_staff()
   order by v.intervention_id, v.version desc
   limit 200
$$;

-- ---------------------------------------------------------------------------------------------
-- Family operations.
-- ---------------------------------------------------------------------------------------------
-- A guardian sets today's plan (family time zone). Sending the same list again returns the same
-- plan; a different list makes a new revision and keeps the old one for history.
create function public.assign_daily_plan(p_child uuid, p_versions uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer := coalesce(array_length(p_versions, 1), 0);
  today date;
  cur_id uuid;
  cur_revision integer;
  new_plan uuid;
begin
  if not private.is_guardian(p_child) then
    raise exception 'Not your child' using errcode = '42501';
  end if;
  if n not between 1 and 6 or array_position(p_versions, null) is not null
     or (select count(distinct v) from unnest(p_versions) v) <> n then
    raise exception 'A plan has one to six different activities' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_versions) v
              where not exists (select 1 from public.intervention_versions iv
                                 where iv.id = v and iv.status = 'approved' and iv.is_published)) then
    raise exception 'Only approved, published content can be assigned' using errcode = '22023';
  end if;

  -- One plan change at a time per child.
  perform 1 from public.child_profiles c where c.id = p_child for update;
  today := private.family_today(p_child);
  select d.id, d.revision into cur_id, cur_revision
    from public.daily_plans d where d.child_id = p_child and d.local_date = today and d.is_current;
  if cur_id is not null then
    if array(select a.intervention_version_id from public.assignments a
              where a.plan_id = cur_id order by a.position) = p_versions then
      return cur_id;
    end if;
    if cur_revision >= 20 then
      raise exception 'Too many plan changes today' using errcode = 'P0001';
    end if;
    update public.daily_plans set is_current = false where id = cur_id;
  end if;

  insert into public.daily_plans (child_id, local_date, revision, created_by)
    values (p_child, today, coalesce(cur_revision, 0) + 1, auth.uid())
    returning id into new_plan;
  insert into public.assignments (plan_id, child_id, intervention_version_id, position)
    select new_plan, p_child, t.v, t.o::smallint from unnest(p_versions) with ordinality as t(v, o);
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'plan.assign', 'child_profile', p_child);
  return new_plan;
end
$$;

-- Called by the child's device. Event and coins are written in one transaction. Returns
-- { duplicate, completed, coins }: whether this was a repeat, whether the assignment is complete,
-- and the coins it earned (once, however many devices complete it).
create function public.record_activity(p_event uuid, p_assignment uuid, p_type text, p_client_time timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_child uuid := private.device_child();
  owner_child uuid;
  inserted uuid;
  is_duplicate boolean := false;
  reward integer;
  key text := 'assignment:' || p_assignment::text;
begin
  if my_child is null then
    raise exception 'Only a linked child device can record activity' using errcode = '42501';
  end if;
  if p_event is null or p_assignment is null or p_client_time is null
     or p_client_time < now() - interval '30 days' or p_client_time > now() + interval '1 day' then
    raise exception 'Invalid activity' using errcode = '22023';
  end if;
  select a.child_id into owner_child from public.assignments a where a.id = p_assignment;
  if owner_child is distinct from my_child then
    raise exception 'Not this child''s activity' using errcode = '42501';
  end if;

  if exists (select 1 from public.activity_events e where e.event_id = p_event) then
    -- A retry. An id that belongs to another child is not this device's to reuse.
    if not exists (select 1 from public.activity_events e
                    where e.event_id = p_event and e.child_id = my_child and e.assignment_id = p_assignment) then
      raise exception 'Invalid activity' using errcode = '22023';
    end if;
    is_duplicate := true;
  else
    if (select count(*) from public.activity_events e
         where e.child_id = my_child and e.server_time > now() - interval '1 day') >= 200 then
      raise exception 'Too much activity today' using errcode = 'P0001';
    end if;
    -- A second completion of the same assignment (another device, another id) is a quiet no-op.
    insert into public.activity_events (event_id, child_id, assignment_id, event_type, client_time)
      values (p_event, my_child, p_assignment, p_type, p_client_time)
      on conflict do nothing
      returning event_id into inserted;
    is_duplicate := inserted is null;
    if inserted is not null and p_type = 'completed' then
      select (iv.content ->> 'coins')::integer into reward
        from public.assignments a join public.intervention_versions iv on iv.id = a.intervention_version_id
       where a.id = p_assignment;
      if coalesce(reward, 0) > 0 then
        insert into public.coin_ledger (child_id, logical_key, amount, reason_code)
          values (my_child, key, reward, 'mission_completed')
          on conflict (child_id, logical_key) do nothing;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'duplicate', is_duplicate,
    'completed', exists (select 1 from public.activity_events e
                          where e.assignment_id = p_assignment and e.event_type = 'completed'),
    'coins', coalesce((select l.amount from public.coin_ledger l
                        where l.child_id = my_child and l.logical_key = key), 0));
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Function privileges.
-- ---------------------------------------------------------------------------------------------
revoke all on function private.has_staff_role(text), private.is_staff() from public;
grant execute on function private.has_staff_role(text), private.is_staff() to authenticated;
revoke all on function private.bilingual(jsonb, integer), private.valid_content(text, jsonb),
  private.family_today(uuid), private.guard_intervention_version(), private.append_only(),
  private.guard_coin_ledger() from public, anon, authenticated;

revoke all on function public.my_staff_roles(), public.submit_content_version(text, text, jsonb),
  public.record_content_review(uuid, text, text), public.publish_content_version(uuid),
  public.unpublish_content(text), public.content_review_queue(),
  public.assign_daily_plan(uuid, uuid[]), public.record_activity(uuid, uuid, text, timestamptz) from public, anon;
grant execute on function public.my_staff_roles(), public.submit_content_version(text, text, jsonb),
  public.record_content_review(uuid, text, text), public.publish_content_version(uuid),
  public.unpublish_content(text), public.content_review_queue(),
  public.assign_daily_plan(uuid, uuid[]), public.record_activity(uuid, uuid, text, timestamptz) to authenticated;
