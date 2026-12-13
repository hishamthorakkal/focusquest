-- FocusQuest week 2: parent accounts, child profiles and who may access them (plan 15.1, 15.2).
--
-- Rules for every table in this project:
--   * Row level security is enabled and denies by default; access is granted only by explicit policies.
--   * Table privileges are granted explicitly; Supabase's automatic grants on the public schema are revoked.
--   * Anonymous Supabase users (child devices, week 4) are also in the `authenticated` role, so every
--     parent-only rule checks private.is_adult() as well as the user id.
--   * Writes that must stay consistent go through security definer functions with an empty search path.

-- Helpers live in a schema the Data API does not expose.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- An adult is a signed-in, non-anonymous user. Email must already be verified to obtain a session.
create function private.is_adult()
returns boolean
language sql
stable
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

-- ---------------------------------------------------------------------------------------------
-- Parent profiles: one per adult auth user, created automatically on sign-up.
-- ---------------------------------------------------------------------------------------------
create table public.parent_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  locale text not null default 'en' check (locale in ('en', 'ml')),
  timezone text not null default 'Asia/Kolkata' check (length(timezone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- Child profiles: a nickname and an age band only. No real names, birth dates or diagnoses.
-- ---------------------------------------------------------------------------------------------
create table public.child_profiles (
  id uuid primary key default gen_random_uuid(),
  nickname text not null check (length(btrim(nickname)) between 1 and 30),
  age_band text not null check (age_band in ('5-6', '7-8', '9-10')),
  theme text not null default 'wild' check (theme in ('wild', 'robo')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Which adults may see a child, and in what role. Only owners will be able to invite caregivers (week 3).
create table public.parent_child_access (
  parent_id uuid not null references public.parent_profiles (id) on delete cascade,
  child_id uuid not null references public.child_profiles (id) on delete cascade,
  role text not null check (role in ('owner', 'caregiver')),
  created_at timestamptz not null default now(),
  primary key (parent_id, child_id)
);
create index parent_child_access_child_id_idx on public.parent_child_access (child_id);

-- Staff roles for content review and administration. Granted by operators only; no client access at all.
create table public.staff_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('admin', 'clinical_reviewer', 'safety_reviewer', 'language_reviewer', 'accessibility_reviewer')),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

-- Audit trail: who did what to which resource. Never free text or personal content (plan 15.2).
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null check (action ~ '^[a-z_.]{1,64}$'),
  resource_type text not null check (resource_type ~ '^[a-z_]{1,64}$'),
  resource_id uuid,
  created_at timestamptz not null default now()
);
create index audit_logs_created_at_idx on public.audit_logs (created_at);

-- ---------------------------------------------------------------------------------------------
-- Membership checks used by policies. Security definer so policies on one table can read another
-- without recursive policy evaluation.
-- ---------------------------------------------------------------------------------------------
create function private.is_guardian(target_child uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_adult() and exists (
    select 1 from public.parent_child_access a
    where a.child_id = target_child and a.parent_id = auth.uid()
  )
$$;

-- Keep updated_at and version honest regardless of what a client sends.
create function private.touch_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_table_name = 'child_profiles' then
    new.version := old.version + 1;
  end if;
  return new;
end
$$;

create trigger parent_profiles_touch before update on public.parent_profiles
  for each row execute function private.touch_row();
create trigger child_profiles_touch before update on public.child_profiles
  for each row execute function private.touch_row();

-- Create a parent profile for each new adult account; anonymous device users get none.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.is_anonymous, false) = false then
    insert into public.parent_profiles (id) values (new.id) on conflict (id) do nothing;
  end if;
  return new;
end
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------------------------
-- Privileges: revoke everything, then grant only what policies are meant to filter.
-- ---------------------------------------------------------------------------------------------
revoke all on public.parent_profiles, public.child_profiles, public.parent_child_access,
  public.staff_roles, public.audit_logs from anon, authenticated;

grant select on public.parent_profiles to authenticated;
grant update (locale, timezone) on public.parent_profiles to authenticated;

grant select on public.child_profiles to authenticated;
grant update (nickname, age_band, theme) on public.child_profiles to authenticated;

grant select on public.parent_child_access to authenticated;

-- staff_roles and audit_logs: no client privileges at all.

alter table public.parent_profiles enable row level security;
alter table public.child_profiles enable row level security;
alter table public.parent_child_access enable row level security;
alter table public.staff_roles enable row level security;
alter table public.audit_logs enable row level security;

create policy "adults read their own profile" on public.parent_profiles
  for select to authenticated using (private.is_adult() and id = auth.uid());
create policy "adults update their own profile" on public.parent_profiles
  for update to authenticated
  using (private.is_adult() and id = auth.uid())
  with check (private.is_adult() and id = auth.uid());

create policy "guardians read their children" on public.child_profiles
  for select to authenticated using (private.is_guardian(id));
create policy "guardians update their children" on public.child_profiles
  for update to authenticated
  using (private.is_guardian(id))
  with check (private.is_guardian(id));

create policy "adults read their own access links" on public.parent_child_access
  for select to authenticated using (private.is_adult() and parent_id = auth.uid());

-- ---------------------------------------------------------------------------------------------
-- create_child: the only way to add a child. Creates the profile and the owner link together.
-- ---------------------------------------------------------------------------------------------
create function public.create_child(p_nickname text, p_age_band text, p_theme text default 'wild')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_child uuid;
  owned integer;
begin
  if not private.is_adult() then
    raise exception 'Only a signed-in adult can add a child' using errcode = '42501';
  end if;

  -- A generous cap that stops runaway or scripted creation; families rarely need more than a few.
  select count(*) into owned from public.parent_child_access
    where parent_id = auth.uid() and role = 'owner';
  if owned >= 10 then
    raise exception 'Child profile limit reached' using errcode = 'P0001';
  end if;

  -- Column check constraints validate nickname, age band and theme.
  insert into public.child_profiles (nickname, age_band, theme)
    values (btrim(p_nickname), p_age_band, coalesce(p_theme, 'wild'))
    returning id into new_child;
  insert into public.parent_child_access (parent_id, child_id, role)
    values (auth.uid(), new_child, 'owner');
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'child.create', 'child_profile', new_child);

  return new_child;
end
$$;

revoke all on function public.create_child(text, text, text) from public, anon;
grant execute on function public.create_child(text, text, text) to authenticated;

revoke all on function private.is_adult() from public;
revoke all on function private.is_guardian(uuid) from public;
grant execute on function private.is_adult() to authenticated;
grant execute on function private.is_guardian(uuid) to authenticated;
revoke all on function private.handle_new_user() from public, anon, authenticated;
revoke all on function private.touch_row() from public, anon, authenticated;
