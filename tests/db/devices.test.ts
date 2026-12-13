// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createUser, emailOf, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';

// Week 4 acceptance tests (plan 15.8): a child device session reaches only its linked child; a revoked
// or expired one reaches nothing; a child session cannot read adult records or change anything.

let db: Db;
let owner: string;
let helper: string;
let stranger: string;
let child: string;
let otherChild: string;

const adult = (user: string): Actor => ({ user });
const deviceOf = (user: string): Actor => ({ user, anonymous: true });

async function newChild(by: string, nickname: string) {
  return as(db, adult(by), async () => {
    const [row] = await db.query<{ id: string }>("select public.create_child($1, '7-8', 'robo', $2) as id", [nickname, V]);
    return row!.id;
  });
}

async function code(by: string, forChild: string, label: string | null = null) {
  return as(db, adult(by), async () => {
    const [row] = await db.query<{ code: string }>('select public.create_device_link($1, $2) as code', [forChild, label]);
    return row!.code;
  });
}

async function link(device: string, value: string) {
  return as(db, deviceOf(device), async () => {
    const [row] = await db.query<{ child: string | null }>('select public.link_child_device($1) as child', [value]);
    return row!.child;
  });
}

async function linkedDevice(forChild = child) {
  const device = await createUser(db, { anonymous: true });
  expect(await link(device, await code(owner, forChild))).toBe(forChild);
  return device;
}

beforeAll(async () => {
  db = await openDb();
  owner = await createUser(db);
  helper = await createUser(db);
  stranger = await createUser(db);
  child = await newChild(owner, 'Asha');
  otherChild = await newChild(owner, 'Ravi');
  // helper becomes a caregiver of Asha
  const token = await as(db, adult(owner), async () => {
    const [row] = await db.query<{ t: string }>('select public.create_invitation($1, $2) as t', [child, emailOf(helper)]);
    return row!.t;
  });
  await as(db, adult(helper), () => db.query('select public.accept_invitation($1, $2)', [token, V]));
}, 60_000);

afterAll(() => db?.close());

// Each test starts with no waiting codes, so the per-child cap of 3 only bites where a test means it to.
beforeEach(async () => {
  await db.query('delete from public.child_device_sessions where device_user_id is null');
});

describe('link codes', () => {
  it('are 8 easy-to-type characters, valid for 10 minutes, stored only as a hash', async () => {
    const value = await code(owner, child, 'Kitchen tablet');
    expect(value).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const [row] = await db.query<{ code_hash: string; minutes: number }>(
      'select code_hash, round(extract(epoch from code_expires_at - now()) / 60) as minutes from public.child_device_sessions where label = $1',
      ['Kitchen tablet'],
    );
    expect(row?.code_hash).not.toContain(value);
    expect(Number(row?.minutes)).toBe(10);
  });

  it('can be created by the owner or a caregiver, not by other families or devices', async () => {
    expect(await errorCode(code(helper, child))).toBe('no error');
    expect(await errorCode(code(stranger, child))).toBe('42501');
    const device = await linkedDevice();
    expect(await errorCode(as(db, deviceOf(device), () => db.query('select public.create_device_link($1)', [child])))).toBe('42501');
  });

  it('allow at most 3 waiting codes per child', async () => {
    const fresh = await newChild(owner, 'Meera');
    for (let i = 0; i < 3; i++) await code(owner, fresh);
    expect(await errorCode(code(owner, fresh))).toBe('P0001');
  });
});

describe('linking a device', () => {
  it('works once, ignoring case, spaces and dashes', async () => {
    const value = await code(owner, child);
    const typed = `${value.slice(0, 4).toLowerCase()} - ${value.slice(4)}`;
    const device = await createUser(db, { anonymous: true });
    expect(await link(device, typed)).toBe(child);
    const another = await createUser(db, { anonymous: true });
    expect(await link(another, value)).toBeNull();
  });

  it('refuses expired codes and wrong codes alike', async () => {
    const value = await code(owner, child, 'Old code');
    await db.query("update public.child_device_sessions set code_expires_at = now() - interval '1 second' where label = 'Old code'");
    const device = await createUser(db, { anonymous: true });
    expect(await link(device, value)).toBeNull();
    expect(await link(device, 'ZZZZZZZZ')).toBeNull();
    // The expired code was removed by the attempt.
    expect(await db.query("select id from public.child_device_sessions where label = 'Old code'")).toEqual([]);
  });

  it('only anonymous device users can link, and a device links to one child only', async () => {
    expect(await errorCode(as(db, adult(owner), () => db.query('select public.link_child_device($1)', ['ABCDEFGH'])))).toBe('42501');
    expect(await errorCode(as(db, 'signed-out', () => db.query('select public.link_child_device($1)', ['ABCDEFGH'])))).toBe('42501');
    const device = await linkedDevice();
    expect(await errorCode(link(device, await code(owner, otherChild)))).toBe('P0006');
  });

  it('allows 10 attempts per device per hour', async () => {
    const device = await createUser(db, { anonymous: true });
    for (let i = 0; i < 10; i++) expect(await link(device, `WRONG${i}AA`)).toBeNull();
    expect(await errorCode(link(device, await code(owner, child)))).toBe('P0001');
  });
});

describe('what a linked device can reach', () => {
  let device: string;
  beforeAll(async () => {
    device = await linkedDevice();
  });

  it('reads its own child and no other', async () => {
    await as(db, deviceOf(device), async () => {
      expect(await db.query('select nickname, theme from public.child_profiles')).toEqual([{ nickname: 'Asha', theme: 'robo' }]);
    });
  });

  it("two families' devices each see only their own child", async () => {
    const theirChild = await newChild(stranger, 'Zoya');
    const theirDevice = await createUser(db, { anonymous: true });
    expect(await link(theirDevice, await code(stranger, theirChild))).toBe(theirChild);
    const mine = await linkedDevice(otherChild);
    await as(db, deviceOf(theirDevice), async () => {
      expect(await db.query('select nickname from public.child_profiles')).toEqual([{ nickname: 'Zoya' }]);
    });
    await as(db, deviceOf(mine), async () => {
      expect(await db.query('select nickname from public.child_profiles')).toEqual([{ nickname: 'Ravi' }]);
    });
  });

  it('reads no adult records', async () => {
    await as(db, deviceOf(device), async () => {
      for (const table of ['parent_profiles', 'parent_child_access', 'consent_records', 'caregiver_invitations', 'child_device_sessions']) {
        expect(await db.query(`select 1 from public.${table}`), table).toEqual([]);
      }
    });
    expect(await errorCode(as(db, deviceOf(device), () => db.query('select * from public.child_guardians($1)', [child])))).toBe('42501');
  });

  it('cannot change its child or do anything an adult does', async () => {
    await as(db, deviceOf(device), async () => {
      expect(await db.query("update public.child_profiles set nickname = 'Changed' where id = $1 returning id", [child])).toEqual([]);
    });
    const calls: [string, unknown[]][] = [
      ["select public.create_child('X', '7-8', 'wild', $1)", [V]],
      ['select public.create_invitation($1, $2)', [child, 'x@example.test']],
      ['select public.delete_child($1)', [child]],
      ['select public.record_consent($1, $2)', [child, V]],
      ['select public.revoke_child_device(id) from public.child_device_sessions limit 1', []],
    ];
    for (const [sql, params] of calls) {
      const result = await errorCode(as(db, deviceOf(device), () => db.query(sql, params)));
      expect(['42501', 'no error'], sql).toContain(result);
      if (result === 'no error') {
        // Only possible for the revoke call, which selects no rows because the device sees no sessions.
        expect(sql).toContain('revoke_child_device');
      }
    }
  });
});

describe('revoking and expiry', () => {
  it('a revoked device reaches nothing on its next request', async () => {
    const device = await linkedDevice();
    const [session] = await db.query<{ id: string }>('select id from public.child_device_sessions where device_user_id = $1', [device]);
    await as(db, adult(owner), () => db.query('select public.revoke_child_device($1)', [session!.id]));
    await as(db, deviceOf(device), async () => {
      expect(await db.query('select id from public.child_profiles')).toEqual([]);
    });
  });

  it('an expired device session reaches nothing', async () => {
    const device = await linkedDevice();
    await db.query("update public.child_device_sessions set expires_at = now() - interval '1 second' where device_user_id = $1", [device]);
    await as(db, deviceOf(device), async () => {
      expect(await db.query('select id from public.child_profiles')).toEqual([]);
    });
  });

  it('a caregiver revokes only devices they linked; the owner revokes any; other families none', async () => {
    const byOwner = await linkedDevice();
    const viaHelper = await createUser(db, { anonymous: true });
    await link(viaHelper, await code(helper, child));
    const idOf = async (device: string) =>
      (await db.query<{ id: string }>('select id from public.child_device_sessions where device_user_id = $1', [device]))[0]!.id;
    const revoke = (user: string, id: string) => errorCode(as(db, adult(user), () => db.query('select public.revoke_child_device($1)', [id])));

    expect(await revoke(helper, await idOf(byOwner))).toBe('42501');
    expect(await revoke(stranger, await idOf(viaHelper))).toBe('42501');
    expect(await revoke(helper, await idOf(viaHelper))).toBe('no error');
    expect(await revoke(owner, await idOf(byOwner))).toBe('no error');
  });

  it('guardians see the device list without code hashes or device user ids', async () => {
    await as(db, adult(helper), async () => {
      const rows = await db.query<{ child_id: string }>('select child_id, label, linked_at, revoked_at from public.child_device_sessions');
      expect(rows.length).toBeGreaterThan(0);
      expect(new Set(rows.map((r) => r.child_id))).toEqual(new Set([child]));
    });
    expect(await errorCode(as(db, adult(owner), () => db.query('select code_hash from public.child_device_sessions')))).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query('select device_user_id from public.child_device_sessions')))).toBe('42501');
    await as(db, adult(stranger), async () => {
      expect(await db.query('select id from public.child_device_sessions where child_id = $1', [child])).toEqual([]);
    });
  });

  it('removing the child removes its device sessions, and the device then sees nothing', async () => {
    const doomed = await newChild(owner, 'Kavi');
    const device = await linkedDevice(doomed);
    await as(db, adult(owner), () => db.query('select public.delete_child($1)', [doomed]));
    expect(await db.query('select id from public.child_device_sessions where child_id = $1', [doomed])).toEqual([]);
    await as(db, deviceOf(device), async () => {
      expect(await db.query('select id from public.child_profiles')).toEqual([]);
    });
  });

  it('signed-out visitors cannot read device sessions or call device functions', async () => {
    expect(await errorCode(as(db, 'signed-out', () => db.query('select 1 from public.child_device_sessions')))).toBe('42501');
    const id = '00000000-0000-0000-0000-000000000000';
    expect(await errorCode(as(db, 'signed-out', () => db.query('select public.create_device_link($1)', [id])))).toBe('42501');
    expect(await errorCode(as(db, 'signed-out', () => db.query('select public.revoke_child_device($1)', [id])))).toBe('42501');
  });
});
