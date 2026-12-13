-- FocusQuest: privacy notice draft 2. The notice now lists everything accounts and linked devices
-- record (added in weeks 5-11), where it is stored, and what a child's device keeps offline.
--
-- Existing agreements stay on record. Until a child's owner agrees to the new version (record_consent,
-- offered on the child's page), that child cannot get new caregiver invitations or device links.
-- Everything else keeps working.

-- Stable rather than immutable: an immutable result may be folded into plans that pooled connections
-- keep, which would hide a change of version like this one.
create or replace function private.current_policy_version()
returns text
language sql
stable
set search_path = ''
as $$ select '2026-12-13-draft-2' $$;

revoke all on function private.current_policy_version() from public, anon, authenticated;
