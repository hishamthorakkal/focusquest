-- FocusQuest week 5: feelings check-ins from a child's device, and the parent's onboarding answers
-- about the child (plan sections 5, 8 and 15.2).
--
-- Coded values only, never free text. No diagnosis is collected: plan section 8 allows it "only when
-- necessary", and nothing needs it yet. The codes here must match the app (src/features/feelings/codes.ts
-- and src/features/onboarding/codes.ts); database tests check every app code is accepted.

-- ---------------------------------------------------------------------------------------------
-- Feelings check-ins. Written only by a linked child device; read by the child's adults. They earn
-- nothing (plan 13.1) and are never shown as a score.
-- ---------------------------------------------------------------------------------------------
create table public.feeling_checkins (
  -- Generated on the device, so a retried upload is recognised and not stored twice (plan 15.3).
  id uuid primary key,
  child_id uuid not null references public.child_profiles (id) on delete cascade,
  feeling_code text not null check (feeling_code in ('happy', 'calm', 'worried', 'cross', 'tired', 'notSure')),
  help_choice text check (help_choice is null or help_choice in ('adult', 'quiet', 'move', 'nothing')),
  client_time timestamptz not null,
  server_time timestamptz not null default now()
);
create index feeling_checkins_child_time_idx on public.feeling_checkins (child_id, server_time desc);

revoke all on public.feeling_checkins from anon, authenticated;
grant select on public.feeling_checkins to authenticated;
alter table public.feeling_checkins enable row level security;

create policy "guardians read their children's check-ins" on public.feeling_checkins
  for select to authenticated using (private.is_guardian(child_id));

-- Called by the device. Repeating the same id does nothing, so a retry never fails for the child.
create function public.record_feeling(p_id uuid, p_feeling text, p_help text, p_client_time timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_child uuid := private.device_child();
begin
  if my_child is null then
    raise exception 'Only a linked child device can record a check-in' using errcode = '42501';
  end if;
  if p_id is null or p_client_time is null
     or p_client_time < now() - interval '30 days' or p_client_time > now() + interval '1 day' then
    raise exception 'Invalid check-in' using errcode = '22023';
  end if;
  if exists (select 1 from public.feeling_checkins where id = p_id) then
    return;
  end if;
  -- Generous: a child checking in many times is fine; a runaway script is not.
  if (select count(*) from public.feeling_checkins
       where child_id = my_child and server_time > now() - interval '1 day') >= 30 then
    raise exception 'Too many check-ins today' using errcode = 'P0001';
  end if;
  -- Column check constraints validate the codes.
  insert into public.feeling_checkins (id, child_id, feeling_code, help_choice, client_time)
    values (p_id, my_child, p_feeling, p_help, p_client_time);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Support profile: what the parent shares during onboarding (plan section 8). Every field optional.
-- Adult-only: a child device cannot read it, because it describes difficulties and supports.
-- ---------------------------------------------------------------------------------------------
create table public.child_support_profiles (
  child_id uuid primary key references public.child_profiles (id) on delete cascade,
  interests text[] not null default '{}' check (
    interests <@ array['robots', 'animals', 'drawing', 'building', 'nature', 'cars', 'music', 'stories', 'sports', 'space']::text[]),
  strengths text[] not null default '{}' check (
    strengths <@ array['curious', 'creative', 'kind', 'energetic', 'funny', 'helpful', 'determined', 'goodMemory']::text[]),
  difficulties text[] not null default '{}' check (
    difficulties <@ array['startingTasks', 'stayingFocused', 'finishingTasks', 'transitions', 'mornings', 'bedtime',
                          'homework', 'bigFeelings', 'waitingTurns', 'screenEndings']::text[]),
  supports text[] not null default '{}' check (
    supports <@ array['visualSchedule', 'timers', 'checklists', 'rewardChart', 'schoolSupport', 'professionalSupport']::text[]),
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

revoke all on public.child_support_profiles from anon, authenticated;
grant select on public.child_support_profiles to authenticated;
alter table public.child_support_profiles enable row level security;

create policy "guardians read their children's support profiles" on public.child_support_profiles
  for select to authenticated using (private.is_guardian(child_id));

-- The owner saves the whole profile at once. Repeated codes are dropped.
create function public.save_support_profile(
  p_child uuid, p_interests text[], p_strengths text[], p_difficulties text[], p_supports text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_interests text[] := array(select distinct unnest(coalesce(p_interests, '{}')) order by 1);
  clean_strengths text[] := array(select distinct unnest(coalesce(p_strengths, '{}')) order by 1);
  clean_difficulties text[] := array(select distinct unnest(coalesce(p_difficulties, '{}')) order by 1);
  clean_supports text[] := array(select distinct unnest(coalesce(p_supports, '{}')) order by 1);
begin
  if not private.is_owner(p_child) then
    raise exception 'Only the child''s owner can change this' using errcode = '42501';
  end if;
  insert into public.child_support_profiles (child_id, interests, strengths, difficulties, supports)
    values (p_child, clean_interests, clean_strengths, clean_difficulties, clean_supports)
    on conflict (child_id) do update
      set interests = excluded.interests,
          strengths = excluded.strengths,
          difficulties = excluded.difficulties,
          supports = excluded.supports,
          version = public.child_support_profiles.version + 1,
          updated_at = now();
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'child.support_profile', 'child_profile', p_child);
end
$$;

revoke all on function public.record_feeling(uuid, text, text, timestamptz) from public, anon;
revoke all on function public.save_support_profile(uuid, text[], text[], text[], text[]) from public, anon;
grant execute on function public.record_feeling(uuid, text, text, timestamptz) to authenticated;
grant execute on function public.save_support_profile(uuid, text[], text[], text[], text[]) to authenticated;
