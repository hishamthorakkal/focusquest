-- FocusQuest week 4: child-mode device sessions (plan 15.1 steps 1-6, 15.2).
--
-- A child's device signs in anonymously, which gives it its own user id with no email. A parent or
-- caregiver creates a short-lived one-time link code for exactly one child; the device redeems it,
-- which activates a child_device_sessions row. Row level security then lets that anonymous user read
-- that one child and nothing else. Adults can list and revoke devices; revocation applies on the
-- next request because every check reads the row.
--
-- Error codes (in addition to those in 20261213130000):
--   P0006  this device is already linked to a child
-- link_child_device returns null for a wrong, used or expired code instead of raising, so that the
-- failed attempt it records is kept (a raised error would roll it back) and the rate limit works.

create table public.child_device_sessions (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.child_profiles (id) on delete cascade,
  linked_by uuid not null references public.parent_profiles (id) on delete cascade,
  label text check (label is null or length(btrim(label)) between 1 and 30),
  -- While waiting to be redeemed: a hash of the code and its expiry. Cleared on redemption.
  code_hash text unique,
  code_expires_at timestamptz,
  -- Once redeemed: the anonymous user, and when the session ends.
  device_user_id uuid unique references auth.users (id) on delete cascade,
  linked_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (code_hash is not null and code_expires_at is not null and device_user_id is null and linked_at is null and expires_at is null)
    or (code_hash is null and code_expires_at is null and device_user_id is not null and linked_at is not null and expires_at is not null)
  )
);
create index child_device_sessions_child_id_idx on public.child_device_sessions (child_id);

-- Redemption attempts, for rate limiting. In the private schema, which clients cannot reach.
create table private.device_link_attempts (
  device_user_id uuid not null,
  attempted_at timestamptz not null default now()
);
create index device_link_attempts_idx on private.device_link_attempts (device_user_id, attempted_at);
revoke all on private.device_link_attempts from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

-- A signed-in anonymous user: a child device, linked or not.
create function private.is_device()
returns boolean
language sql
stable
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = true
$$;

-- The child this device may act for: only through an unexpired, unrevoked session. Null otherwise.
create function private.device_child()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.child_id from public.child_device_sessions s
   where private.is_device()
     and s.device_user_id = auth.uid()
     and s.revoked_at is null
     and s.expires_at > now()
$$;

-- Unredeemed codes past their expiry are removed; they hold nothing anyone needs.
create function private.expire_device_codes()
returns void
language sql
set search_path = ''
as $$
  delete from public.child_device_sessions where device_user_id is null and code_expires_at <= now()
$$;

-- An 8-character code from 32 unambiguous characters (no 0, O, 1, I): 40 random bits. Bytes 6 and 8
-- of a version 4 UUID carry fixed bits, so only fully random bytes are used; 256 is a multiple of 32,
-- so the modulo is unbiased.
create function private.new_device_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea := uuid_send(gen_random_uuid());
  positions constant integer[] := array[0, 1, 2, 3, 4, 5, 10, 11];
  code text := '';
  i integer;
begin
  foreach i in array positions loop
    code := code || substr(alphabet, (get_byte(bytes, i) % 32) + 1, 1);
  end loop;
  return code;
end
$$;

-- Codes are typed by people: ignore case, spaces and dashes.
create function private.normalise_device_code(code text)
returns text
language sql
immutable
set search_path = ''
as $$ select upper(regexp_replace(coalesce(code, ''), '[\s-]', '', 'g')) $$;

-- ---------------------------------------------------------------------------------------------
-- Privileges and policies
-- ---------------------------------------------------------------------------------------------
revoke all on public.child_device_sessions from anon, authenticated;
-- Every column except code_hash and device_user_id.
grant select (id, child_id, linked_by, label, code_expires_at, linked_at, expires_at, revoked_at, created_at)
  on public.child_device_sessions to authenticated;

alter table public.child_device_sessions enable row level security;

create policy "guardians read their children's devices" on public.child_device_sessions
  for select to authenticated using (private.is_guardian(child_id));

-- A linked device can read its own child's profile, and only that.
create policy "linked devices read their child" on public.child_profiles
  for select to authenticated using (id = private.device_child());

-- ---------------------------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------------------------

-- An adult who helps with the child creates a one-time code, valid for 10 minutes.
create function public.create_device_link(p_child uuid, p_label text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  code text;
  link uuid;
begin
  if not private.is_guardian(p_child) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not private.has_current_consent(p_child) then
    raise exception 'Review the current privacy notice first' using errcode = 'P0003';
  end if;

  perform private.expire_device_codes();

  if (select count(*) from public.child_device_sessions where child_id = p_child and device_user_id is null) >= 3
     or (select count(*) from public.child_device_sessions
          where child_id = p_child and revoked_at is null and expires_at > now()) >= 10 then
    raise exception 'Device limit reached' using errcode = 'P0001';
  end if;

  -- A collision with another live code is astronomically unlikely; the unique index would reject it.
  code := private.new_device_code();
  insert into public.child_device_sessions (child_id, linked_by, label, code_hash, code_expires_at)
    values (p_child, auth.uid(), nullif(btrim(p_label), ''), private.token_hash(code), now() + interval '10 minutes')
    returning id into link;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'device.link_code', 'child_device_session', link);
  return code;
end
$$;

-- The device redeems a code. Returns the child id, or null for any code that cannot be used.
create function public.link_child_device(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  link public.child_device_sessions%rowtype;
begin
  if not private.is_device() then
    raise exception 'Only a child device can be linked' using errcode = '42501';
  end if;
  if exists (select 1 from public.child_device_sessions where device_user_id = auth.uid()) then
    raise exception 'This device is already linked' using errcode = 'P0006';
  end if;
  -- 10 attempts per device user per hour. With 40-bit codes that live 10 minutes, guessing is hopeless.
  if (select count(*) from private.device_link_attempts
       where device_user_id = auth.uid() and attempted_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many attempts' using errcode = 'P0001';
  end if;
  insert into private.device_link_attempts (device_user_id) values (auth.uid());

  perform private.expire_device_codes();

  select * into link from public.child_device_sessions
   where code_hash = private.token_hash(private.normalise_device_code(p_code))
     and device_user_id is null
   for update;
  if not found then
    return null;
  end if;

  update public.child_device_sessions
     set code_hash = null, code_expires_at = null,
         device_user_id = auth.uid(), linked_at = now(), expires_at = now() + interval '90 days'
   where id = link.id;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'device.link', 'child_device_session', link.id);
  return link.child_id;
end
$$;

-- The child's owner can revoke any device for the child; another adult only the ones they linked.
-- An unredeemed code is simply deleted.
create function public.revoke_child_device(p_session uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  link public.child_device_sessions%rowtype;
begin
  select * into link from public.child_device_sessions where id = p_session;
  if not found
     or not private.is_guardian(link.child_id)
     or not (private.is_owner(link.child_id) or link.linked_by = auth.uid()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if link.device_user_id is null then
    delete from public.child_device_sessions where id = p_session;
  else
    update public.child_device_sessions set revoked_at = coalesce(revoked_at, now()) where id = p_session;
  end if;
  insert into public.audit_logs (actor_id, action, resource_type, resource_id)
    values (auth.uid(), 'device.revoke', 'child_device_session', p_session);
end
$$;

revoke all on function public.create_device_link(uuid, text) from public, anon;
revoke all on function public.link_child_device(text) from public, anon;
revoke all on function public.revoke_child_device(uuid) from public, anon;
grant execute on function public.create_device_link(uuid, text) to authenticated;
grant execute on function public.link_child_device(text) to authenticated;
grant execute on function public.revoke_child_device(uuid) to authenticated;

-- device_child is used by a row level security policy, so the querying role needs it.
revoke all on function private.device_child() from public;
grant execute on function private.device_child() to authenticated;
revoke all on function private.is_device() from public;
grant execute on function private.is_device() to authenticated;
revoke all on function private.expire_device_codes() from public, anon, authenticated;
revoke all on function private.new_device_code() from public, anon, authenticated;
revoke all on function private.normalise_device_code(text) from public, anon, authenticated;
