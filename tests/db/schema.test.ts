// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb, type Db } from './db';

// Week 12 security review: rules that hold across the whole database, so a new table or function
// that forgets one fails here instead of relying on someone noticing. On CI this runs against real
// Supabase Postgres, whose default privileges grant everything to anon and authenticated unless a
// migration takes it away.

let db: Db;
const names = async (sql: string) => (await db.query<{ n: string }>(sql)).map((r) => r.n).sort();
const inSchemas = "n.nspname in ('public', 'private')";

beforeAll(async () => {
  db = await openDb();
}, 60_000);

afterAll(() => db?.close());

describe('tables', () => {
  it('every table in public has row level security', async () => {
    expect(
      await names("select c.relname as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity"),
    ).toEqual([]);
  });

  it('there are no views, which could bypass row level security', async () => {
    expect(await names("select c.relname as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('v', 'm')")).toEqual([]);
  });

  it('nobody signed out can read any table', async () => {
    expect(
      await names("select c.relname as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('anon', c.oid, 'SELECT')"),
    ).toEqual([]);
  });

  it('no table can be inserted into, deleted from or wholly updated directly; changes go through functions', async () => {
    expect(
      await names(`select c.relname || ':' || r.role || ':' || p.priv as n
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         cross join (values ('anon'), ('authenticated')) r(role)
         cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('TRIGGER'), ('REFERENCES')) p(priv)
        where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege(r.role, c.oid, p.priv)`),
    ).toEqual([]);
  });

  it('only these columns can be updated directly, each guarded by an update policy', async () => {
    expect(
      await names(`select table_name || '.' || column_name || ':' || grantee || ':' || privilege_type as n
         from information_schema.column_privileges
        where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type <> 'SELECT'`),
    ).toEqual([
      'child_profiles.age_band:authenticated:UPDATE',
      'child_profiles.nickname:authenticated:UPDATE',
      'child_profiles.theme:authenticated:UPDATE',
      'parent_profiles.locale:authenticated:UPDATE',
      'parent_profiles.timezone:authenticated:UPDATE',
    ]);
    expect(await names("select tablename || ':' || cmd as n from pg_policies where schemaname = 'public' and cmd <> 'SELECT'")).toEqual([
      'child_profiles:UPDATE',
      'parent_profiles:UPDATE',
    ]);
  });

  it('every policy applies to signed-in users only', async () => {
    expect(await names("select tablename || ':' || policyname as n from pg_policies where schemaname = 'public' and roles <> array['authenticated']::name[]")).toEqual([]);
  });

  // Child devices sign in anonymously, so "signed in" alone says nothing; Supabase's Security Advisor
  // warns about this for every table. Each policy must name who it is for.
  it('every policy says whose rows: the child’s adults, the child’s own device, the adult themselves, or staff', async () => {
    expect(
      await names(`select tablename || ':' || policyname as n from pg_policies where schemaname = 'public'
        and not (qual ~ 'private\\.(is_guardian|is_owner|is_adult|is_staff)\\(|private\\.device_child\\(\\)')`),
    ).toEqual([]);
    expect(await names("select tablename || ':' || policyname as n from pg_policies where schemaname = 'public' and cmd <> 'SELECT' and with_check is null")).toEqual([]);
  });
});

describe('functions', () => {
  it('every function sets an empty search path, so no one can slip in a look-alike table or function', async () => {
    expect(
      await names(`select n.nspname || '.' || p.proname as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where ${inSchemas} and not coalesce(p.proconfig @> array['search_path=""'], false)`),
    ).toEqual([]);
  });

  it('nothing can be run by someone signed out', async () => {
    expect(
      await names(`select n.nspname || '.' || p.proname as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where ${inSchemas} and has_function_privilege('anon', p.oid, 'EXECUTE')`),
    ).toEqual([]);
  });

  it('signed-in users can run only the private helpers that row level security policies need', async () => {
    expect(
      await names(`select p.proname as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and has_function_privilege('authenticated', p.oid, 'EXECUTE')`),
    ).toEqual(['device_child', 'has_staff_role', 'is_adult', 'is_device', 'is_guardian', 'is_owner', 'is_staff']);
  });

  it('the app’s functions are exactly these; a new one must be added here on purpose', async () => {
    expect(
      await names(`select p.proname as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'EXECUTE')`),
    ).toEqual([
      'accept_invitation', 'adaptation_signals', 'assign_daily_plan', 'child_guardians', 'confirm_offline_practice',
      'content_review_queue', 'create_child', 'create_device_link', 'create_invitation', 'delete_child',
      'delete_child_routine', 'delete_observation', 'device_seen', 'family_today', 'link_child_device',
      'my_staff_roles', 'pause_activities', 'publish_content_version', 'record_activity', 'record_consent',
      'record_content_review', 'record_feeling', 'record_observation', 'record_routine_step', 'remove_guardian',
      'resume_activities', 'revoke_child_device', 'revoke_invitation', 'save_child_routine', 'save_goal',
      'save_lesson_progress', 'save_support_profile', 'submit_content_version', 'todays_plan', 'todays_routines',
      'unpublish_content',
    ]);
    // And none of public's functions is left unreachable by mistake.
    expect(
      await names(`select p.proname as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and not has_function_privilege('authenticated', p.oid, 'EXECUTE')`),
    ).toEqual([]);
  });

  it('nobody signed out or signed in can use the private schema’s tables', async () => {
    expect(
      await names(`select c.relname || ':' || r.role as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
        cross join (values ('anon'), ('authenticated')) r(role)
        where n.nspname = 'private' and c.relkind = 'r'
          and (has_table_privilege(r.role, c.oid, 'SELECT') or has_table_privilege(r.role, c.oid, 'INSERT')
               or has_table_privilege(r.role, c.oid, 'UPDATE') or has_table_privilege(r.role, c.oid, 'DELETE'))`),
    ).toEqual([]);
  });
});
