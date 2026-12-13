-- FocusQuest week 7: each family's own routines, routine step completions, and today's plan for the
-- child's device and adults (plan sections 3, 5, 6, 15.2 and 15.3).
--
-- Routine steps are coded, never free text: each code has a picture and a translated label in the app
-- (src/features/routines/codes.ts), so a routine shows in both languages and can hold nothing personal.
-- A database test checks every app code is accepted.

create table public.child_routines (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.child_profiles (id) on delete cascade,
  name_code text not null check (name_code in ('morning', 'afterSchool', 'homework', 'screenEnd', 'evening', 'bedtime')),
  steps text[] not null check (
    cardinality(steps) between 1 and 10
    and steps <@ array[
      'wake', 'toilet', 'washFace', 'brushTeeth', 'getDressed', 'breakfast', 'packBag', 'shoes',
      'clearSpace', 'getMaterials', 'openBook', 'tryOne', 'askForHelp', 'takeBreak', 'packAway',
      'fiveMinuteWarning', 'finishLevel', 'deviceAway', 'chooseOffline',
      'tidyToys', 'bath', 'pyjamas', 'drinkWater', 'story', 'lightsOut']::text[]),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, child_id)
);
create index child_routines_child_idx on public.child_routines (child_id);

create table public.routine_completions (
  -- Generated on the device, so a retried upload is recognised (plan 15.3).
  event_id uuid primary key,
  child_id uuid not null,
  routine_id uuid not null,
  local_date date not null,
  step_code text not null,
  client_time timestamptz not null,
  server_time timestamptz not null default now(),
  foreign key (routine_id, child_id) references public.child_routines (id, child_id) on delete cascade,
  -- The logical completion: one per child, routine, day and step, whichever device ticks it first.
  unique (routine_id, local_date, step_code)
);
create index routine_completions_child_idx on public.routine_completions (child_id, local_date);

revoke all on public.child_routines, public.routine_completions from anon, authenticated;
grant select on public.child_routines to authenticated;
grant select on public.routine_completions to authenticated;
alter table public.child_routines enable row level security;
alter table public.routine_completions enable row level security;

create policy "guardians and the child's device read routines" on public.child_routines
  for select to authenticated using (private.is_guardian(child_id) or child_id = private.device_child());
create policy "guardians and the child's device read routine ticks" on public.routine_completions
  for select to authenticated using (private.is_guardian(child_id) or child_id = private.device_child());

-- A completed routine earns coins once per day; the key carries the family's date.
alter table public.coin_ledger drop constraint coin_ledger_logical_key_check;
alter table public.coin_ledger add constraint coin_ledger_logical_key_check
  check (logical_key ~ '^[a-z_]{1,32}:[0-9a-f-]{36}(:[0-9]{4}-[0-9]{2}-[0-9]{2})?$');
alter table public.coin_ledger drop constraint coin_ledger_reason_code_check;
alter table public.coin_ledger add constraint coin_ledger_reason_code_check
  check (reason_code in ('mission_completed', 'routine_completed'));

-- ---------------------------------------------------------------------------------------------
-- Adults edit routines. Version checks stop one adult silently overwriting another's change
-- (plan 15.3 step 6): a stale version is refused with P0007 and the app reloads.
-- ---------------------------------------------------------------------------------------------
create function public.save_child_routine(p_routine uuid, p_child uuid, p_name text, p_steps text[], p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_id uuid;
  saved_version integer;
  current_version integer;
begin
  if not private.is_guardian(p_child) then
    raise exception 'Not your child' using errcode = '42501';
  end if;
  if p_steps is null or array_position(p_steps, null) is not null
     or (select count(distinct s) from unnest(p_steps) s) <> cardinality(p_steps) then
    raise exception 'Each step appears once' using errcode = '22023';
  end if;

  if p_routine is null then
    perform 1 from public.child_profiles c where c.id = p_child for update;
    if (select count(*) from public.child_routines r where r.child_id = p_child) >= 12 then
      raise exception 'Too many routines' using errcode = 'P0001';
    end if;
    -- Check constraints validate the name and step codes.
    insert into public.child_routines (child_id, name_code, steps)
      values (p_child, p_name, p_steps)
      returning id, version into saved_id, saved_version;
  else
    select r.version into current_version from public.child_routines r
     where r.id = p_routine and r.child_id = p_child for update;
    if not found then
      raise exception 'No such routine for this child' using errcode = '42501';
    end if;
    if current_version is distinct from p_version then
      raise exception 'Changed by someone else' using errcode = 'P0007';
    end if;
    update public.child_routines
       set name_code = p_name, steps = p_steps, version = version + 1, updated_at = now()
     where id = p_routine
     returning id, version into saved_id, saved_version;
  end if;

  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'routine.save', 'child_profile', p_child);
  return jsonb_build_object('id', saved_id, 'version', saved_version);
end
$$;

create function public.delete_child_routine(p_routine uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  routine_child uuid;
begin
  select r.child_id into routine_child from public.child_routines r where r.id = p_routine;
  if routine_child is null or not private.is_guardian(routine_child) then
    raise exception 'Not your child''s routine' using errcode = '42501';
  end if;
  delete from public.child_routines where id = p_routine;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'routine.delete', 'child_profile', routine_child);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- The child's device ticks or unticks a step for today (family time zone). Unticking never takes
-- coins back (plan 13.1). Returns { done: [step codes ticked today], completed, coins, earnedNow },
-- where earnedNow says whether this very tick earned the coins (so the child is told only once).
-- ---------------------------------------------------------------------------------------------
create function public.record_routine_step(p_event uuid, p_routine uuid, p_step text, p_done boolean, p_client_time timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_child uuid := private.device_child();
  routine_steps text[];
  today date;
  done_steps text[];
  key text;
  new_coin bigint;
  routine_coins constant integer := 3; -- placeholder, matches the demo's coinValues.routineCompleted
begin
  if my_child is null then
    raise exception 'Only a linked child device can tick routine steps' using errcode = '42501';
  end if;
  if p_event is null or p_done is null or p_client_time is null
     or p_client_time < now() - interval '30 days' or p_client_time > now() + interval '1 day' then
    raise exception 'Invalid routine step' using errcode = '22023';
  end if;
  select r.steps into routine_steps from public.child_routines r where r.id = p_routine and r.child_id = my_child;
  if routine_steps is null then
    raise exception 'Not this child''s routine' using errcode = '42501';
  end if;
  if not (p_step = any (routine_steps)) then
    raise exception 'Not a step of this routine' using errcode = '22023';
  end if;
  today := private.family_today(my_child);
  key := 'routine:' || p_routine::text || ':' || to_char(today, 'YYYY-MM-DD');

  if (select count(*) from public.routine_completions c
       where c.child_id = my_child and c.server_time > now() - interval '1 day') >= 300 then
    raise exception 'Too many routine ticks today' using errcode = 'P0001';
  end if;

  if p_done then
    insert into public.routine_completions (event_id, child_id, routine_id, local_date, step_code, client_time)
      values (p_event, my_child, p_routine, today, p_step, p_client_time)
      on conflict do nothing;
  else
    delete from public.routine_completions
     where routine_id = p_routine and local_date = today and step_code = p_step;
  end if;

  done_steps := array(select c.step_code from public.routine_completions c
                       where c.routine_id = p_routine and c.local_date = today
                         and c.step_code = any (routine_steps)
                       order by array_position(routine_steps, c.step_code));
  if cardinality(done_steps) = cardinality(routine_steps) then
    insert into public.coin_ledger (child_id, logical_key, amount, reason_code)
      values (my_child, key, routine_coins, 'routine_completed')
      on conflict (child_id, logical_key) do nothing
      returning id into new_coin;
  end if;

  return jsonb_build_object(
    'done', to_jsonb(done_steps),
    'completed', cardinality(done_steps) = cardinality(routine_steps),
    'coins', coalesce((select l.amount from public.coin_ledger l where l.child_id = my_child and l.logical_key = key), 0),
    'earnedNow', new_coin is not null);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Today, as the family's calendar sees it. The device asks for its own child; an adult names one.
-- ---------------------------------------------------------------------------------------------
create function private.child_in_view(p_child uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.device_child(), case when private.is_guardian(p_child) then p_child end)
$$;

-- Today's plan: activities in order, with their approved content and whether each is complete.
create function public.todays_plan(p_child uuid default null)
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
                                 where e.assignment_id = a.id and e.event_type = 'completed'))
         order by a.position), '[]'::jsonb)
    from public.daily_plans d
    join public.assignments a on a.plan_id = d.id
    join public.intervention_versions iv on iv.id = a.intervention_version_id
   where d.child_id = private.child_in_view(p_child)
     and d.is_current
     and d.local_date = private.family_today(d.child_id)
$$;

-- The child's routines with the steps ticked today.
create function public.todays_routines(p_child uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id,
           'name', r.name_code,
           'steps', to_jsonb(r.steps),
           'version', r.version,
           'done', to_jsonb(array(
             select c.step_code from public.routine_completions c
              where c.routine_id = r.id and c.local_date = private.family_today(r.child_id)
                and c.step_code = any (r.steps)
              order by array_position(r.steps, c.step_code))))
         order by r.created_at), '[]'::jsonb)
    from public.child_routines r
   where r.child_id = private.child_in_view(p_child)
$$;

revoke all on function private.child_in_view(uuid) from public, anon, authenticated;
revoke all on function public.save_child_routine(uuid, uuid, text, text[], integer), public.delete_child_routine(uuid),
  public.record_routine_step(uuid, uuid, text, boolean, timestamptz), public.todays_plan(uuid),
  public.todays_routines(uuid) from public, anon;
grant execute on function public.save_child_routine(uuid, uuid, text, text[], integer), public.delete_child_routine(uuid),
  public.record_routine_step(uuid, uuid, text, boolean, timestamptz), public.todays_plan(uuid),
  public.todays_routines(uuid) to authenticated;
