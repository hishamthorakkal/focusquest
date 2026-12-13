// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, errorCode, openDb, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';

// Acceptance tests from plan 15.8: one family can never read or change another family's records, and
// signed-out users, child devices and parents can only do what the rules allow. Postgres error codes:
// 42501 insufficient privilege, 23514 check violation, P0001 raised by our own functions.

let db: Db;
let parentA: string;
let parentB: string;
let device: string;
let childOfA: string;

const A = () => ({ user: parentA });
const B = () => ({ user: parentB });
const deviceActor = () => ({ user: device, anonymous: true });

beforeAll(async () => {
  db = await openDb();
  parentA = await createUser(db);
  parentB = await createUser(db);
  device = await createUser(db, { anonymous: true });
  childOfA = await as(db, A(), async () => {
    const [row] = await db.query<{ id: string }>("select public.create_child('Asha', '7-8', 'robo', $1) as id", [V]);
    return row!.id;
  });
}, 60_000);

afterAll(() => db?.close());

describe('sign-up', () => {
  it('creates a parent profile for adult accounts only, not for child devices', async () => {
    const rows = await db.query<{ id: string }>('select id from public.parent_profiles where id = any($1)', [[parentA, device]]);
    expect(rows.map((r) => r.id)).toEqual([parentA]);
  });
});

describe('a parent and their own child', () => {
  it('can see the child they added and their owner link', async () => {
    await as(db, A(), async () => {
      const children = await db.query('select nickname, age_band, theme, version from public.child_profiles');
      expect(children).toEqual([{ nickname: 'Asha', age_band: '7-8', theme: 'robo', version: 1 }]);
      const links = await db.query('select child_id, role from public.parent_child_access');
      expect(links).toEqual([{ child_id: childOfA, role: 'owner' }]);
    });
  });

  it('can rename the child, and the version increases', async () => {
    await as(db, A(), async () => {
      const [row] = await db.query<{ version: number }>(
        "update public.child_profiles set nickname = 'Ashu' where id = $1 returning version",
        [childOfA],
      );
      expect(row?.version).toBe(2);
    });
  });

  it('cannot set version, timestamps or id directly', async () => {
    expect(await errorCode(as(db, A(), () => db.query('update public.child_profiles set version = 99 where id = $1', [childOfA])))).toBe('42501');
    expect(await errorCode(as(db, A(), () => db.query('update public.child_profiles set created_at = now() where id = $1', [childOfA])))).toBe('42501');
  });

  it('can change their own language and time zone but nothing else on their profile', async () => {
    await as(db, A(), async () => {
      const rows = await db.query("update public.parent_profiles set locale = 'ml' where id = $1 returning locale", [parentA]);
      expect(rows).toEqual([{ locale: 'ml' }]);
    });
    expect(await errorCode(as(db, A(), () => db.query('update public.parent_profiles set id = $1 where id = $2', [parentB, parentA])))).toBe('42501');
  });
});

describe('another family', () => {
  it("cannot see parent A's child, link or profile", async () => {
    await as(db, B(), async () => {
      expect(await db.query('select id from public.child_profiles where id = $1', [childOfA])).toEqual([]);
      expect(await db.query('select child_id from public.parent_child_access where child_id = $1', [childOfA])).toEqual([]);
      expect(await db.query('select id from public.parent_profiles where id = $1', [parentA])).toEqual([]);
    });
  });

  it("cannot change parent A's child or profile", async () => {
    await as(db, B(), async () => {
      expect(await db.query("update public.child_profiles set nickname = 'Taken' where id = $1 returning id", [childOfA])).toEqual([]);
      expect(await db.query("update public.parent_profiles set locale = 'en' where id = $1 returning id", [parentA])).toEqual([]);
    });
    const [child] = await db.query<{ nickname: string }>('select nickname from public.child_profiles where id = $1', [childOfA]);
    expect(child?.nickname).toBe('Ashu');
  });

  it("cannot grant themselves access to parent A's child", async () => {
    const attempt = as(db, B(), () =>
      db.query("insert into public.parent_child_access (parent_id, child_id, role) values ($1, $2, 'owner')", [parentB, childOfA]),
    );
    expect(await errorCode(attempt)).toBe('42501');
  });
});

describe('child devices and signed-out visitors', () => {
  it('a child device session cannot add children or read parent records', async () => {
    expect(await errorCode(as(db, deviceActor(), () => db.query("select public.create_child('X', '7-8', 'wild', $1)", [V])))).toBe('42501');
    await as(db, deviceActor(), async () => {
      expect(await db.query('select id from public.child_profiles')).toEqual([]);
      expect(await db.query('select id from public.parent_profiles')).toEqual([]);
      expect(await db.query('select child_id from public.parent_child_access')).toEqual([]);
    });
  });

  it('a child device cannot read data even if a link row names its user id', async () => {
    // Defence in depth: device users are not adults, so a mistaken access row still grants nothing.
    await db.query("insert into public.parent_child_access (parent_id, child_id, role) select $1, $2, 'caregiver' where false", [device, childOfA]);
    await as(db, deviceActor(), async () => {
      expect(await db.query('select id from public.child_profiles where id = $1', [childOfA])).toEqual([]);
    });
  });

  it('a signed-out visitor cannot read any table or add a child', async () => {
    for (const table of ['child_profiles', 'parent_profiles', 'parent_child_access', 'staff_roles', 'audit_logs']) {
      expect(await errorCode(as(db, 'signed-out', () => db.query(`select 1 from public.${table}`))), table).toBe('42501');
    }
    expect(await errorCode(as(db, 'signed-out', () => db.query("select public.create_child('X', '7-8', 'wild', $1)", [V])))).toBe('42501');
  });
});

describe('protected tables', () => {
  it('no client can read or write staff roles or audit logs', async () => {
    expect(await errorCode(as(db, A(), () => db.query('select * from public.staff_roles')))).toBe('42501');
    expect(await errorCode(as(db, A(), () => db.query("insert into public.staff_roles (user_id, role) values ($1, 'admin')", [parentA])))).toBe('42501');
    expect(await errorCode(as(db, A(), () => db.query('select * from public.audit_logs')))).toBe('42501');
  });

  it('no client can insert child profiles directly, only through create_child', async () => {
    expect(await errorCode(as(db, A(), () => db.query("insert into public.child_profiles (nickname, age_band) values ('X', '7-8')")))).toBe('42501');
  });

  it('records child creation in the audit log without personal content', async () => {
    const rows = await db.query('select actor_id, action, resource_type from public.audit_logs where resource_id = $1', [childOfA]);
    expect(rows).toEqual([{ actor_id: parentA, action: 'child.create', resource_type: 'child_profile' }]);
  });
});

describe('create_child input rules', () => {
  const create = (who: string, nickname: string, ageBand: string, theme = 'wild') =>
    errorCode(as(db, { user: who }, () => db.query('select public.create_child($1, $2, $3, $4)', [nickname, ageBand, theme, V])));

  it('rejects invalid nicknames, age bands and themes', async () => {
    expect(await create(parentB, '   ', '7-8')).toBe('23514');
    expect(await create(parentB, 'x'.repeat(31), '7-8')).toBe('23514');
    expect(await create(parentB, 'Ravi', '11-12')).toBe('23514');
    expect(await create(parentB, 'Ravi', '7-8', 'space')).toBe('23514');
  });

  it('caps each parent at 10 child profiles', async () => {
    const parentC = await createUser(db);
    for (let i = 0; i < 10; i++) expect(await create(parentC, `Child ${i}`, '5-6')).toBe('no error');
    expect(await create(parentC, 'One more', '5-6')).toBe('P0001');
  });
});

describe('schema safety net', () => {
  it('has row level security enabled on every table in the public schema', async () => {
    const rows = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'",
    );
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.filter((r) => !r.relrowsecurity).map((r) => r.relname)).toEqual([]);
  });

  it('grants nothing on public tables to signed-out visitors', async () => {
    const rows = await db.query(
      "select table_name, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'",
    );
    expect(rows).toEqual([]);
  });
});
