-- FocusQuest week 8: Parent Academy lessons and offline practice (plan sections 12, 13.1 and 15.2).
--
--   * Lessons are reviewed content of kind 'lesson', with a programme week (1-12) and a practice task.
--     Each adult's progress is private to them: read or not, and a coded note on how practice went.
--   * Offline practice is reviewed content of kind 'offline'. It is assigned in the daily plan like a
--     mission. The child can say it is done, but its coins are added only when one of the child's adults
--     confirms it, because the app cannot see it happen (plan 13.1, parent-awarded coins).
--   * Published content is now visible to adults only; a child's device sees just the content assigned
--     to its child. Lessons are for adults.

-- ---------------------------------------------------------------------------------------------
-- Content shape: two more rules. Must match src/content/schema.ts (a database test compares them).
--   lesson:  { title, steps (the lesson's pages), ageBands, week: 1..12, practice: {en, ml} }
--   offline: { title, steps, ageBands, coins: 0..50 }
-- ---------------------------------------------------------------------------------------------
alter table public.intervention_versions drop constraint intervention_versions_kind_check;
alter table public.intervention_versions add constraint intervention_versions_kind_check
  check (kind in ('mission', 'demonstration', 'routine', 'lesson', 'offline'));

create or replace function private.valid_content(p_kind text, c jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  allowed text[] := case
    when p_kind in ('mission', 'offline') then array['title', 'steps', 'ageBands', 'coins']
    when p_kind = 'lesson' then array['title', 'steps', 'ageBands', 'week', 'practice']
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
  if p_kind in ('mission', 'offline') then
    if jsonb_typeof(c -> 'coins') is distinct from 'number' or (c ->> 'coins') !~ '^[0-9]{1,2}$'
       or (c ->> 'coins')::integer > 50 then
      return false;
    end if;
  end if;
  if p_kind = 'lesson' then
    if jsonb_typeof(c -> 'week') is distinct from 'number' or (c ->> 'week') !~ '^[0-9]{1,2}$'
       or (c ->> 'week')::integer not between 1 and 12 then
      return false;
    end if;
    if not private.bilingual(c -> 'practice', 300) then
      return false;
    end if;
  end if;
  return true;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Who sees published content: adults, and a device only for what is assigned to its child.
-- ---------------------------------------------------------------------------------------------
drop policy "families read published or assigned content" on public.intervention_versions;
create policy "adults read published content; everyone reads content assigned to their child"
  on public.intervention_versions for select to authenticated using (
    status = 'approved' and (
      (is_published and private.is_adult())
      or exists (select 1 from public.assignments a where a.intervention_version_id = intervention_versions.id)
    )
  );

-- ---------------------------------------------------------------------------------------------
-- Offline practice coins come from an adult's confirmation, never from the device.
-- ---------------------------------------------------------------------------------------------
alter table public.coin_ledger drop constraint coin_ledger_reason_code_check;
alter table public.coin_ledger add constraint coin_ledger_reason_code_check
  check (reason_code in ('mission_completed', 'routine_completed', 'offline_practice'));

-- Same as week 6, except that only a mission's own completion earns coins on the device.
create or replace function public.record_activity(p_event uuid, p_assignment uuid, p_type text, p_client_time timestamptz)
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
    insert into public.activity_events (event_id, child_id, assignment_id, event_type, client_time)
      values (p_event, my_child, p_assignment, p_type, p_client_time)
      on conflict do nothing
      returning event_id into inserted;
    is_duplicate := inserted is null;
    if inserted is not null and p_type = 'completed' then
      select (iv.content ->> 'coins')::integer into reward
        from public.assignments a join public.intervention_versions iv on iv.id = a.intervention_version_id
       where a.id = p_assignment and iv.kind = 'mission';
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

-- An adult confirms offline practice happened (with or without the child tapping "done"), within a
-- week of its plan day. Coins are added once; the practice is marked complete if it was not yet.
-- Returns { coins, earnedNow }.
create function public.confirm_offline_practice(p_assignment uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a_child uuid;
  a_kind text;
  a_date date;
  reward integer;
  key text := 'offline:' || p_assignment::text;
  new_coin bigint;
begin
  select a.child_id, iv.kind, d.local_date, (iv.content ->> 'coins')::integer
    into a_child, a_kind, a_date, reward
    from public.assignments a
    join public.daily_plans d on d.id = a.plan_id
    join public.intervention_versions iv on iv.id = a.intervention_version_id
   where a.id = p_assignment;
  if a_child is null or not private.is_guardian(a_child) then
    raise exception 'Not your child''s practice' using errcode = '42501';
  end if;
  if a_kind <> 'offline' then
    raise exception 'Only offline practice is confirmed by an adult' using errcode = '22023';
  end if;
  if a_date < private.family_today(a_child) - 7 then
    raise exception 'Too long ago to confirm' using errcode = '22023';
  end if;

  insert into public.activity_events (event_id, child_id, assignment_id, event_type, client_time)
    values (gen_random_uuid(), a_child, p_assignment, 'completed', now())
    on conflict do nothing;
  if coalesce(reward, 0) > 0 then
    insert into public.coin_ledger (child_id, logical_key, amount, reason_code)
      values (a_child, key, reward, 'offline_practice')
      on conflict (child_id, logical_key) do nothing
      returning id into new_coin;
  end if;
  if new_coin is not null then
    insert into public.audit_logs (actor_id, action, resource_type, resource_id)
      values (auth.uid(), 'practice.confirm', 'child_profile', a_child);
  end if;
  return jsonb_build_object(
    'coins', coalesce((select l.amount from public.coin_ledger l where l.child_id = a_child and l.logical_key = key), 0),
    'earnedNow', new_coin is not null);
end
$$;

-- Today's plan, now also saying whether offline practice has been confirmed by an adult.
create or replace function public.todays_plan(p_child uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'assignment', a.id,
           'version', iv.id,
           'interventionId', iv.intervention_id,
           'kind', iv.kind,
           'content', iv.content,
           'completed', exists (select 1 from public.activity_events e
                                 where e.assignment_id = a.id and e.event_type = 'completed'),
           'confirmed', exists (select 1 from public.coin_ledger l
                                 where l.child_id = a.child_id and l.logical_key = 'offline:' || a.id::text))
         order by a.position), '[]'::jsonb)
    from public.daily_plans d
    join public.assignments a on a.plan_id = d.id
    join public.intervention_versions iv on iv.id = a.intervention_version_id
   where d.child_id = private.child_in_view(p_child)
     and d.is_current
     and d.local_date = private.family_today(d.child_id)
$$;

-- ---------------------------------------------------------------------------------------------
-- Parent Academy progress: private to each adult.
-- ---------------------------------------------------------------------------------------------
create table public.parent_lesson_progress (
  parent_id uuid not null references public.parent_profiles (id) on delete cascade,
  lesson_version_id uuid not null references public.intervention_versions (id),
  status text not null check (status in ('started', 'completed')),
  -- How the week's practice went, as the adult sees it. Coded; optional.
  practice_result text check (practice_result is null or practice_result in ('tried', 'notYet', 'hard')),
  updated_at timestamptz not null default now(),
  primary key (parent_id, lesson_version_id)
);

revoke all on public.parent_lesson_progress from anon, authenticated;
grant select on public.parent_lesson_progress to authenticated;
alter table public.parent_lesson_progress enable row level security;
create policy "adults read their own lesson progress" on public.parent_lesson_progress
  for select to authenticated using (private.is_adult() and parent_id = auth.uid());

create function public.save_lesson_progress(p_lesson uuid, p_status text, p_practice text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_adult() then
    raise exception 'Lessons are for adults' using errcode = '42501';
  end if;
  -- A published approved lesson, or one this adult already started (it may have been replaced since).
  if not exists (select 1 from public.intervention_versions v
                  where v.id = p_lesson and v.kind = 'lesson' and v.status = 'approved'
                    and (v.is_published or exists (select 1 from public.parent_lesson_progress p
                                                    where p.parent_id = auth.uid() and p.lesson_version_id = v.id))) then
    raise exception 'No such lesson' using errcode = '22023';
  end if;
  -- Check constraints validate the codes.
  insert into public.parent_lesson_progress (parent_id, lesson_version_id, status, practice_result)
    values (auth.uid(), p_lesson, p_status, p_practice)
    on conflict (parent_id, lesson_version_id) do update
      set status = case when public.parent_lesson_progress.status = 'completed' then 'completed' else excluded.status end,
          practice_result = coalesce(excluded.practice_result, public.parent_lesson_progress.practice_result),
          updated_at = now();
end
$$;

revoke all on function public.confirm_offline_practice(uuid), public.save_lesson_progress(uuid, text, text) from public, anon;
grant execute on function public.confirm_offline_practice(uuid), public.save_lesson_progress(uuid, text, text) to authenticated;
