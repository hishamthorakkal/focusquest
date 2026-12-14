-- FocusQuest week 12 security review (tests/db/schema.test.ts checks these rules across the whole
-- database on every CI run).
--
-- private.metric_range_ok (week 9) kept Postgres's default EXECUTE for PUBLIC. Nobody signed out could
-- reach it (no USAGE on the private schema) and it reads no data, but every other helper is closed by
-- default and opened only where needed. It is used only inside a check constraint and by
-- record_observation, which run as the owner.
revoke all on function private.metric_range_ok(text, integer) from public, anon, authenticated;
