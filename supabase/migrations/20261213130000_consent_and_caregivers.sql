-- FocusQuest week 3: consent, owner-only changes, caregiver invitations and removing a child
-- (plan 15.1, 15.2, 15.4). Same rules as the week 2 migration: deny by default, explicit grants,
-- adults only, privileged writes through security definer functions with an empty search path.
--
-- Error codes raised here, for the app to map to messages:
--   42501  not allowed (wrong person, role or signed-out)
--   22023  invalid input (email)
--   P0001  a limit was reached
--   P0002  invitation not valid (unknown, used, revoked, expired or for another email); deliberately one code
--   P0003  the privacy notice version the app showed is not the current one
--   P0004  that email cannot be invited (your own, or already helping with this child)
--   P0005  sign in again first (destructive action needs a recent password sign-in)

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

-- The privacy notice version a guardian agrees to. Must match src/features/auth/policy.ts; a test checks.
-- "draft" until counsel has reviewed the notice (plan section 25).
create function private.current_policy_version()
returns text
language sql
immutable
set search_path = ''
as $$ select '2026-12-13-draft' $$;

create function private.is_owner(target_child uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_adult() and exists (
    select 1 from public.parent_child_access a
    where a.child_id = target_child and a.parent_id = auth.uid() and a.role = 'owner'
  )
$$;

-- True when this session's most recent password sign-in is at most max_age_seconds old. Reads the
-- JWT's amr claim; token refreshes are listed there too and deliberately do not count.
create function private.signed_in_within(max_age_seconds integer)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select max((m ->> 'timestamp')::bigint)
       from jsonb_array_elements(
         case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end
       ) m
      where m ->> 'method' in ('password', 'recovery'))
      >= extract(epoch from now())::bigint - max_age_seconds,
    false)
$$;

-- ---------------------------------------------------------------------------------------------
-- Consent: one row each time a guardian agrees to a privacy notice version for a child. Removing the
-- child, or a caregiver leaving, deletes the rows (plan 15.4 proposed default: keep no consent record).
-- ---------------------------------------------------------------------------------------------
create table public.consent_records (
  id bigint generated always as identity primary key,
  guardian_id uuid not null references public.parent_profiles (id) on delete cascade,
  child_id uuid not null references public.child_profiles (id) on delete cascade,
  role text not null check (role in ('owner', 'caregiver')),
  policy_version text not null check (length(policy_version) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (guardian_id, child_id, policy_version)
);
create index consent_records_child_id_idx on public.consent_records (child_id);

-- The owner has agreed to the current notice for this child.
create function private.has_current_consent(target_child uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.consent_records c
    where c.child_id = target_child and c.role = 'owner'
      and c.policy_version = private.current_policy_version()
  )
$$;

-- ---------------------------------------------------------------------------------------------
-- Caregiver invitations. The owner shares a one-time link; only an adult signed in with the invited
-- email can use it. Only a hash of the token is stored. The email is kept only while the invitation
-- is pending (the check constraint enforces it).
-- ---------------------------------------------------------------------------------------------
create table public.caregiver_invitations (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.child_profiles (id) on delete cascade,
  invited_by uuid not null references public.parent_profiles (id) on delete cascade,
  invitee_email text check (invitee_email is null or (length(invitee_email) <= 254 and invitee_email = lower(invitee_email))),
  token_hash text not null unique,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now(),
  check ((status = 'pending') = (invitee_email is not null))
);
create index caregiver_invitations_child_id_idx on public.caregiver_invitations (child_id);
create index caregiver_invitations_pending_idx on public.caregiver_invitations (expires_at) where status = 'pending';

-- Marks past-due invitations expired and erases their email. Runs at the start of every invitation
-- function, so expired emails are erased by the next successful invitation activity by anyone (a
-- refused call rolls back, cleanup included). Expired links are refused either way. A scheduled job
-- (pg_cron on the hosted project) should call this hourly so erasure does not depend on activity.
create function private.expire_invitations()
returns void
language sql
set search_path = ''
as $$
  update public.caregiver_invitations
     set status = 'expired', invitee_email = null
   where status = 'pending' and expires_at <= now()
$$;

create function private.token_hash(token text)
returns text
language sql
immutable
set search_path = ''
as $$ select encode(sha256(convert_to(token, 'UTF8')), 'hex') $$;

-- ---------------------------------------------------------------------------------------------
-- Privileges and policies for the new tables, and owner-only edits of child profiles
-- ---------------------------------------------------------------------------------------------
revoke all on public.consent_records, public.caregiver_invitations from anon, authenticated;

grant select on public.consent_records to authenticated;
-- Every column except token_hash.
grant select (id, child_id, invited_by, invitee_email, status, expires_at, created_at)
  on public.caregiver_invitations to authenticated;

alter table public.consent_records enable row level security;
alter table public.caregiver_invitations enable row level security;

create policy "adults read their own consent records" on public.consent_records
  for select to authenticated using (private.is_adult() and guardian_id = auth.uid());

create policy "owners read their children's invitations" on public.caregiver_invitations
  for select to authenticated using (private.is_owner(child_id));

-- Caregivers can see a child but only the owner changes the profile.
drop policy "guardians update their children" on public.child_profiles;
create policy "owners update their children" on public.child_profiles
  for update to authenticated
  using (private.is_owner(id))
  with check (private.is_owner(id));

-- ---------------------------------------------------------------------------------------------
-- create_child now also records the owner's consent, in the same transaction.
-- ---------------------------------------------------------------------------------------------
drop function public.create_child(text, text, text);

create function public.create_child(p_nickname text, p_age_band text, p_theme text, p_consent_version text)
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
  if p_consent_version is distinct from private.current_policy_version() then
    raise exception 'The privacy notice has changed; reload and review it' using errcode = 'P0003';
  end if;

  select count(*) into owned from public.parent_child_access
    where parent_id = auth.uid() and role = 'owner';
  if owned >= 10 then
    raise exception 'Child profile limit reached' using errcode = 'P0001';
  end if;

  insert into public.child_profiles (nickname, age_band, theme)
    values (btrim(p_nickname), p_age_band, coalesce(p_theme, 'wild'))
    returning id into new_child;
  insert into public.parent_child_access (parent_id, child_id, role)
    values (auth.uid(), new_child, 'owner');
  insert into public.consent_records (guardian_id, child_id, role, policy_version)
    values (auth.uid(), new_child, 'owner', p_consent_version);
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'child.create', 'child_profile', new_child);

  return new_child;
end
$$;

-- Agree to the current notice again, for example after it changes.
create function public.record_consent(p_child uuid, p_consent_version text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_role text;
begin
  select a.role into my_role from public.parent_child_access a
    where a.child_id = p_child and a.parent_id = auth.uid();
  if not private.is_adult() or my_role is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_consent_version is distinct from private.current_policy_version() then
    raise exception 'The privacy notice has changed; reload and review it' using errcode = 'P0003';
  end if;
  insert into public.consent_records (guardian_id, child_id, role, policy_version)
    values (auth.uid(), p_child, my_role, p_consent_version)
    on conflict (guardian_id, child_id, policy_version) do nothing;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Invitations
-- ---------------------------------------------------------------------------------------------

-- Returns the one-time token. It is shown to the owner once and never stored.
create function public.create_invitation(p_child uuid, p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  token text;
  invitation uuid;
begin
  if not private.is_owner(p_child) then
    raise exception 'Only the child''s owner can invite' using errcode = '42501';
  end if;
  if not private.has_current_consent(p_child) then
    raise exception 'Review the current privacy notice first' using errcode = 'P0003';
  end if;
  if length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Invalid email' using errcode = '22023';
  end if;

  perform private.expire_invitations();

  if v_email = lower(coalesce(auth.jwt() ->> 'email', '')) or exists (
    select 1 from public.parent_child_access a join auth.users u on u.id = a.parent_id
    where a.child_id = p_child and lower(u.email) = v_email
  ) then
    raise exception 'That email cannot be invited for this child' using errcode = 'P0004';
  end if;

  -- Inviting the same email again replaces the earlier link.
  update public.caregiver_invitations
     set status = 'revoked', invitee_email = null
   where child_id = p_child and status = 'pending' and invitee_email = v_email;

  if (select count(*) from public.caregiver_invitations where child_id = p_child and status = 'pending') >= 5
     or (select count(*) from public.parent_child_access where child_id = p_child) >= 6
     or (select count(*) from public.caregiver_invitations
          where invited_by = auth.uid() and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Invitation limit reached' using errcode = 'P0001';
  end if;

  -- Two random UUIDs: 244 random bits, from the server's cryptographic random source.
  token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.caregiver_invitations (child_id, invited_by, invitee_email, token_hash)
    values (p_child, auth.uid(), v_email, private.token_hash(token))
    returning id into invitation;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'invitation.create', 'caregiver_invitation', invitation);

  return token;
end
$$;

create function public.accept_invitation(p_token text, p_consent_version text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite public.caregiver_invitations%rowtype;
begin
  if not private.is_adult() then
    raise exception 'Only a signed-in adult can accept an invitation' using errcode = '42501';
  end if;
  if p_consent_version is distinct from private.current_policy_version() then
    raise exception 'The privacy notice has changed; reload and review it' using errcode = 'P0003';
  end if;

  perform private.expire_invitations();

  select * into invite from public.caregiver_invitations
    where token_hash = private.token_hash(coalesce(p_token, '')) and status = 'pending'
    for update;
  -- One answer for unknown, used, revoked, expired and wrong-email, so the link reveals nothing.
  if not found or invite.invitee_email is distinct from lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'This invitation is not valid' using errcode = 'P0002';
  end if;

  insert into public.parent_child_access (parent_id, child_id, role)
    values (auth.uid(), invite.child_id, 'caregiver')
    on conflict (parent_id, child_id) do nothing;
  insert into public.consent_records (guardian_id, child_id, role, policy_version)
    values (auth.uid(), invite.child_id, 'caregiver', p_consent_version)
    on conflict (guardian_id, child_id, policy_version) do nothing;
  update public.caregiver_invitations set status = 'accepted', invitee_email = null where id = invite.id;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'invitation.accept', 'caregiver_invitation', invite.id);

  return invite.child_id;
end
$$;

create function public.revoke_invitation(p_invitation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_child uuid;
begin
  select child_id into target_child from public.caregiver_invitations where id = p_invitation;
  if target_child is null or not private.is_owner(target_child) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.caregiver_invitations
     set status = 'revoked', invitee_email = null
   where id = p_invitation and status = 'pending';
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'invitation.revoke', 'caregiver_invitation', p_invitation);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Who helps with a child. Any guardian sees the list; emails are shown only to the owner, and each
-- caregiver sees their own.
-- ---------------------------------------------------------------------------------------------
create function public.child_guardians(p_child uuid)
returns table (parent_id uuid, role text, email text, is_me boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_guardian(p_child) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
    select a.parent_id, a.role,
           case when private.is_owner(p_child) or a.parent_id = auth.uid() then u.email::text end,
           a.parent_id = auth.uid()
      from public.parent_child_access a
      join auth.users u on u.id = a.parent_id
     where a.child_id = p_child
     order by a.role = 'owner' desc, a.created_at;
end
$$;

-- The owner removes a caregiver, or a caregiver leaves. The owner link cannot be removed this way.
create function public.remove_guardian(p_child uuid, p_parent uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_adult()
     or not exists (select 1 from public.parent_child_access
                     where child_id = p_child and parent_id = p_parent and role = 'caregiver')
     or not (private.is_owner(p_child) or p_parent = auth.uid()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  delete from public.parent_child_access where child_id = p_child and parent_id = p_parent;
  delete from public.consent_records where child_id = p_child and guardian_id = p_parent;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'guardian.remove', 'child_profile', p_child);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- delete_child: the owner removes a child and everything linked to it. Withdrawing consent means
-- this. Needs a password sign-in in the last 10 minutes (plan 15.1: reauthenticate for deletion).
-- ---------------------------------------------------------------------------------------------
create function public.delete_child(p_child uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_owner(p_child) then
    raise exception 'Only the child''s owner can remove the child' using errcode = '42501';
  end if;
  if not private.signed_in_within(600) then
    raise exception 'Sign in again to confirm' using errcode = 'P0005';
  end if;
  -- Cascades to access links, consent records and invitations. The audit entry keeps only the
  -- child's random id, which no longer points to anything.
  delete from public.child_profiles where id = p_child;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'child.delete', 'child_profile', p_child);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Function privileges: client-callable functions for signed-in users only; helpers for nobody
-- except where row level security policies need them.
-- ---------------------------------------------------------------------------------------------
revoke all on function public.create_child(text, text, text, text) from public, anon;
revoke all on function public.record_consent(uuid, text) from public, anon;
revoke all on function public.create_invitation(uuid, text) from public, anon;
revoke all on function public.accept_invitation(text, text) from public, anon;
revoke all on function public.revoke_invitation(uuid) from public, anon;
revoke all on function public.child_guardians(uuid) from public, anon;
revoke all on function public.remove_guardian(uuid, uuid) from public, anon;
revoke all on function public.delete_child(uuid) from public, anon;
grant execute on function public.create_child(text, text, text, text) to authenticated;
grant execute on function public.record_consent(uuid, text) to authenticated;
grant execute on function public.create_invitation(uuid, text) to authenticated;
grant execute on function public.accept_invitation(text, text) to authenticated;
grant execute on function public.revoke_invitation(uuid) to authenticated;
grant execute on function public.child_guardians(uuid) to authenticated;
grant execute on function public.remove_guardian(uuid, uuid) to authenticated;
grant execute on function public.delete_child(uuid) to authenticated;

revoke all on function private.is_owner(uuid) from public;
grant execute on function private.is_owner(uuid) to authenticated;
revoke all on function private.current_policy_version() from public, anon, authenticated;
revoke all on function private.signed_in_within(integer) from public, anon, authenticated;
revoke all on function private.has_current_consent(uuid) from public, anon, authenticated;
revoke all on function private.expire_invitations() from public, anon, authenticated;
revoke all on function private.token_hash(text) from public, anon, authenticated;
