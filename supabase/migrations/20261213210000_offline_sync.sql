-- FocusQuest week 11: offline use on the child's device (plan 15.3).
--
--   * Routine ticks made offline count for the family day they were made on, not the day they were
--     uploaded. The day comes from the device's clock, so it is only trusted within limits: today or
--     yesterday in the family's time zone. Older ticks are refused and dropped from the device's outbox.
--     Coins still come from the server and are still once per routine per day.
--   * device_seen(): a linked device reports that it reached the server, after uploading anything it
--     had waiting. The child's adults see "last connected" for each device, so a device that has been
--     offline for days (and may hold unuploaded changes) stands out (plan 15.3 step 2).
--   * Activities and feelings check-ins already accept late uploads: each carries its own event id and
--     its device time, and the server keeps the first copy of an event it is sent twice.

alter table public.child_device_sessions add column last_seen_at timestamptz;

revoke all on public.child_device_sessions from anon, authenticated;
grant select (id, child_id, linked_by, label, code_expires_at, linked_at, expires_at, revoked_at, created_at, last_seen_at)
  on public.child_device_sessions to authenticated;

-- The family's calendar day at a given moment.
create function private.family_date_at(target_child uuid, at timestamptz)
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
    return (at at time zone coalesce(tz, 'Asia/Kolkata'))::date;
  exception when others then
    return (at at time zone 'Asia/Kolkata')::date;
  end;
end
$$;

create or replace function public.record_routine_step(p_event uuid, p_routine uuid, p_step text, p_done boolean, p_client_time timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_child uuid := private.device_child();
  routine_steps text[];
  step_day date;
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
  -- The day the child ticked it; a device clock running ahead never moves a tick into the future.
  step_day := private.family_date_at(my_child, least(p_client_time, now()));
  if step_day < private.family_today(my_child) - 1 then
    raise exception 'Routine step too old' using errcode = '22023';
  end if;
  key := 'routine:' || p_routine::text || ':' || to_char(step_day, 'YYYY-MM-DD');

  if (select count(*) from public.routine_completions c
       where c.child_id = my_child and c.server_time > now() - interval '1 day') >= 300 then
    raise exception 'Too many routine ticks today' using errcode = 'P0001';
  end if;

  if p_done then
    insert into public.routine_completions (event_id, child_id, routine_id, local_date, step_code, client_time)
      values (p_event, my_child, p_routine, step_day, p_step, p_client_time)
      on conflict do nothing;
  else
    delete from public.routine_completions
     where routine_id = p_routine and local_date = step_day and step_code = p_step;
  end if;

  done_steps := array(select c.step_code from public.routine_completions c
                       where c.routine_id = p_routine and c.local_date = step_day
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

-- A linked device says it reached the server. Written at most once every five minutes per device.
create function public.device_seen()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.device_child() is null then
    raise exception 'Only a linked child device can report in' using errcode = '42501';
  end if;
  update public.child_device_sessions s
     set last_seen_at = now()
   where s.device_user_id = auth.uid()
     and s.revoked_at is null
     and (s.last_seen_at is null or s.last_seen_at < now() - interval '5 minutes');
end
$$;

revoke all on function private.family_date_at(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.device_seen() from public, anon;
grant execute on function public.device_seen() to authenticated;
