-- FocusQuest week 10: safety checks and the signals behind the adaptation rules (plan sections 9 and 14).
--
--   * Safety filter on plans (plan 9: "safety filter → approved intervention library"): only child
--     activities (missions, demonstrations, offline practice) whose age bands include the child's
--     can be assigned. Parent lessons and routine templates never reach a child's plan.
--   * Pause (plan 14: "suspend repeated distress"; plan 9: "increased conflict or distress → pause and
--     review"): any of the child's adults can pause new activities for 1-14 days. While paused, the
--     child's device shows no planned activities and no new plan can be set. Routines and feelings
--     check-ins stay available (plan 6: retain access to essential routine tools).
--   * adaptation_signals(): coded counts from the last 7 and 14 days for the rules in
--     src/features/adapt/rules.ts. Adults only; nothing here is shown to the child.
--   * Suggestions are advice to the adults and never change a plan by themselves.

create table public.child_activity_pauses (
  child_id uuid primary key references public.child_profiles (id) on delete cascade,
  -- The last day of the pause, in the family's time zone (inclusive).
  paused_until date not null,
  reason_code text not null check (reason_code in ('distress', 'conflict', 'tired', 'unwell', 'other')),
  set_by uuid references public.parent_profiles (id) on delete set null,
  set_at timestamptz not null default now()
);

revoke all on public.child_activity_pauses from anon, authenticated;
grant select on public.child_activity_pauses to authenticated;
alter table public.child_activity_pauses enable row level security;
create policy "guardians read pauses" on public.child_activity_pauses
  for select to authenticated using (private.is_guardian(child_id));

create function private.activities_paused(p_child uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.child_activity_pauses p
                  where p.child_id = p_child and p.paused_until >= private.family_today(p_child))
$$;

create function public.pause_activities(p_child uuid, p_days integer, p_reason text)
returns date
language plpgsql
security definer
set search_path = ''
as $$
declare
  until_day date;
begin
  if not private.is_guardian(p_child) then
    raise exception 'Not your child' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 14 then
    raise exception 'A pause lasts 1 to 14 days' using errcode = '22023';
  end if;
  until_day := private.family_today(p_child) + p_days - 1;
  -- Check constraints validate the reason code.
  insert into public.child_activity_pauses (child_id, paused_until, reason_code, set_by)
    values (p_child, until_day, p_reason, auth.uid())
    on conflict (child_id) do update
      set paused_until = excluded.paused_until, reason_code = excluded.reason_code,
          set_by = excluded.set_by, set_at = now();
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'activities.pause', 'child_profile', p_child);
  return until_day;
end
$$;

create function public.resume_activities(p_child uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_guardian(p_child) then
    raise exception 'Not your child' using errcode = '42501';
  end if;
  delete from public.child_activity_pauses where child_id = p_child;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'activities.resume', 'child_profile', p_child);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Same as week 6, plus the safety filter and the pause.
-- ---------------------------------------------------------------------------------------------
create or replace function public.assign_daily_plan(p_child uuid, p_versions uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer := coalesce(array_length(p_versions, 1), 0);
  band text;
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
  select c.age_band into band from public.child_profiles c where c.id = p_child;
  if exists (select 1 from unnest(p_versions) v
              where not exists (select 1 from public.intervention_versions iv
                                 where iv.id = v and iv.status = 'approved' and iv.is_published
                                   and iv.kind in ('mission', 'demonstration', 'offline')
                                   and iv.content -> 'ageBands' ? band)) then
    raise exception 'Only approved, published child activities for this age can be assigned' using errcode = '22023';
  end if;

  -- One plan change at a time per child.
  perform 1 from public.child_profiles c where c.id = p_child for update;
  if private.activities_paused(p_child) then
    raise exception 'Activities are paused' using errcode = '55000';
  end if;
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

-- Same as week 8, except that a child's device sees no planned activities while they are paused.
-- Adults still see the plan, so they know what is waiting.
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
     and not (private.device_child() is not null and private.activities_paused(d.child_id))
$$;

-- ---------------------------------------------------------------------------------------------
-- Signals for the adaptation rules: coded counts only, for the child's adults.
-- ---------------------------------------------------------------------------------------------
create function public.adaptation_signals(p_child uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date;
  result jsonb;
begin
  if not private.is_guardian(p_child) then
    raise exception 'Not your child' using errcode = '42501';
  end if;
  today := private.family_today(p_child);

  with feelings as (
    select f.feeling_code, f.help_choice, f.server_time::date as day
      from public.feeling_checkins f
     where f.child_id = p_child and f.server_time > now() - interval '7 days'
  ), planned as (
    select a.id, iv.kind
      from public.daily_plans d
      join public.assignments a on a.plan_id = d.id
      join public.intervention_versions iv on iv.id = a.intervention_version_id
     where d.child_id = p_child and d.is_current and d.local_date > today - 14 and d.local_date <= today
  ), events as (
    select e.event_type, p.kind
      from public.activity_events e join planned p on p.id = e.assignment_id
  )
  select jsonb_build_object(
    'feelings7', jsonb_build_object(
      'checkins', (select count(*) from feelings),
      'worried', (select count(*) from feelings where feeling_code = 'worried'),
      'cross', (select count(*) from feelings where feeling_code = 'cross'),
      'tired', (select count(*) from feelings where feeling_code = 'tired'),
      'distressDays', (select count(distinct day) from feelings where feeling_code in ('worried', 'cross')),
      'askedForAdult', (select count(*) from feelings where help_choice = 'adult')),
    'activity14', jsonb_build_object(
      'planned', (select count(*) from planned),
      'completed', (select count(*) from events where event_type = 'completed'),
      'paused', (select count(*) from events where event_type = 'paused'),
      'skipped', (select count(*) from events where event_type = 'skipped'),
      'digitalCompleted', (select count(*) from events where event_type = 'completed' and kind <> 'offline'),
      'offlinePlanned', (select count(*) from planned where kind = 'offline'),
      'offlineConfirmed', (select count(*) from public.coin_ledger l
                            where l.child_id = p_child and l.reason_code = 'offline_practice'
                              and l.server_time > now() - interval '14 days')),
    'routineDays7', (select count(distinct r.local_date) from public.routine_completions r
                      where r.child_id = p_child and r.local_date > today - 7 and r.local_date <= today),
    'pausedUntil', (select to_char(p.paused_until, 'YYYY-MM-DD') from public.child_activity_pauses p
                     where p.child_id = p_child and p.paused_until >= today),
    'today', to_char(today, 'YYYY-MM-DD'))
  into result;
  return result;
end
$$;

revoke all on function
  private.activities_paused(uuid),
  public.pause_activities(uuid, integer, text),
  public.resume_activities(uuid),
  public.adaptation_signals(uuid)
  from public, anon;
grant execute on function
  public.pause_activities(uuid, integer, text),
  public.resume_activities(uuid),
  public.adaptation_signals(uuid)
  to authenticated;
