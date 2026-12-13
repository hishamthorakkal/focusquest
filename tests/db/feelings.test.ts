// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, emailOf, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';
import { feelingOptions, helpOptions } from '../../src/features/feelings/codes';
import { supportProfileOptions } from '../../src/features/onboarding/codes';

// Week 5: feelings check-ins (device writes, adults read) and the onboarding support profile
// (owner writes, adults read, devices see nothing).

let db: Db;
let owner: string;
let helper: string;
let stranger: string;
let child: string;
let device: string;
let unlinked: string;

const adult = (user: string): Actor => ({ user });
const deviceOf = (user: string): Actor => ({ user, anonymous: true });

const record = (who: Actor, feeling: string, help: string | null = null, id = randomUUID(), at = new Date()) =>
  as(db, who, () => db.query('select public.record_feeling($1, $2, $3, $4)', [id, feeling, help, at.toISOString()]));

const save = (who: string, profile: Partial<Record<keyof typeof supportProfileOptions, string[]>>, forChild = child) =>
  as(db, adult(who), () =>
    db.query('select public.save_support_profile($1, $2, $3, $4, $5)', [
      forChild,
      profile.interests ?? [],
      profile.strengths ?? [],
      profile.difficulties ?? [],
      profile.supports ?? [],
    ]),
  );

beforeAll(async () => {
  db = await openDb();
  owner = await createUser(db);
  helper = await createUser(db);
  stranger = await createUser(db);
  child = await as(db, adult(owner), async () => {
    const [row] = await db.query<{ id: string }>("select public.create_child('Asha', '7-8', 'wild', $1) as id", [V]);
    return row!.id;
  });
  const token = await as(db, adult(owner), async () => {
    const [row] = await db.query<{ t: string }>('select public.create_invitation($1, $2) as t', [child, emailOf(helper)]);
    return row!.t;
  });
  await as(db, adult(helper), () => db.query('select public.accept_invitation($1, $2)', [token, V]));
  device = await createUser(db, { anonymous: true });
  const code = await as(db, adult(owner), async () => {
    const [row] = await db.query<{ c: string }>('select public.create_device_link($1) as c', [child]);
    return row!.c;
  });
  await as(db, deviceOf(device), () => db.query('select public.link_child_device($1)', [code]));
  unlinked = await createUser(db, { anonymous: true });
}, 60_000);

afterAll(() => db?.close());

describe('feelings check-ins', () => {
  it('accepts every feeling and help choice the app offers, from the linked device', async () => {
    for (const { id } of feelingOptions) expect(await errorCode(record(deviceOf(device), id)), id).toBe('no error');
    for (const help of helpOptions) expect(await errorCode(record(deviceOf(device), 'calm', help)), help).toBe('no error');
  });

  it('rejects codes the app does not offer, and implausible times', async () => {
    expect(await errorCode(record(deviceOf(device), 'furious'))).toBe('23514');
    expect(await errorCode(record(deviceOf(device), 'calm', 'shout'))).toBe('23514');
    expect(await errorCode(record(deviceOf(device), 'calm', null, randomUUID(), new Date(Date.now() + 3 * 86_400_000)))).toBe('22023');
    expect(await errorCode(record(deviceOf(device), 'calm', null, randomUUID(), new Date(Date.now() - 40 * 86_400_000)))).toBe('22023');
  });

  it('stores a retried upload once', async () => {
    const id = randomUUID();
    await record(deviceOf(device), 'worried', 'adult', id);
    await record(deviceOf(device), 'worried', 'adult', id);
    const rows = await db.query('select feeling_code from public.feeling_checkins where id = $1', [id]);
    expect(rows).toEqual([{ feeling_code: 'worried' }]);
  });

  it('can only be recorded by a linked device, for its own child', async () => {
    expect(await errorCode(record(adult(owner), 'happy'))).toBe('42501');
    expect(await errorCode(record(deviceOf(unlinked), 'happy'))).toBe('42501');
    expect(await errorCode(record('signed-out', 'happy'))).toBe('42501');
    const [{ children }] = (await db.query<{ children: string[] }>(
      'select array_agg(distinct child_id::text) as children from public.feeling_checkins',
    )) as [{ children: string[] }];
    expect(children).toEqual([child]);
  });

  it('can be read by the child’s adults, not by other families or the device itself', async () => {
    for (const who of [owner, helper]) {
      await as(db, adult(who), async () => {
        const rows = await db.query('select id from public.feeling_checkins');
        expect(rows.length).toBeGreaterThan(5);
      });
    }
    await as(db, adult(stranger), async () => {
      expect(await db.query('select id from public.feeling_checkins')).toEqual([]);
    });
    await as(db, deviceOf(device), async () => {
      expect(await db.query('select id from public.feeling_checkins')).toEqual([]);
    });
  });

  it('cannot be written or changed directly', async () => {
    const insert = as(db, deviceOf(device), () =>
      db.query("insert into public.feeling_checkins (id, child_id, feeling_code, client_time) values ($1, $2, 'happy', now())", [randomUUID(), child]),
    );
    expect(await errorCode(insert)).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query("update public.feeling_checkins set feeling_code = 'happy'")))).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query('delete from public.feeling_checkins')))).toBe('42501');
  });
});

describe('support profile', () => {
  it('accepts every option the app offers', async () => {
    await save(owner, {
      interests: [...supportProfileOptions.interests],
      strengths: [...supportProfileOptions.strengths],
      difficulties: [...supportProfileOptions.difficulties],
      supports: [...supportProfileOptions.supports],
    });
    const [row] = await db.query<{ n: number }>('select cardinality(difficulties) as n from public.child_support_profiles where child_id = $1', [child]);
    expect(Number(row?.n)).toBe(supportProfileOptions.difficulties.length);
  });

  it('replaces the whole profile, drops repeats and counts versions', async () => {
    await save(owner, { interests: ['robots', 'robots', 'animals'], difficulties: ['mornings'] });
    const [row] = await db.query('select interests, strengths, difficulties, supports, version from public.child_support_profiles where child_id = $1', [child]);
    expect(row).toEqual({ interests: ['animals', 'robots'], strengths: [], difficulties: ['mornings'], supports: [], version: 2 });
  });

  it('rejects anything outside the coded lists', async () => {
    expect(await errorCode(save(owner, { difficulties: ['ADHD'] }))).toBe('23514');
    expect(await errorCode(save(owner, { interests: ['free text here'] }))).toBe('23514');
  });

  it('only the owner can save it; caregivers can read it; devices and other families see nothing', async () => {
    expect(await errorCode(save(helper, { interests: ['cars'] }))).toBe('42501');
    expect(await errorCode(save(stranger, { interests: ['cars'] }))).toBe('42501');
    expect(
      await errorCode(as(db, deviceOf(device), () => db.query("select public.save_support_profile($1, '{cars}', '{}', '{}', '{}')", [child]))),
    ).toBe('42501');
    await as(db, adult(helper), async () => {
      expect(await db.query('select difficulties from public.child_support_profiles')).toEqual([{ difficulties: ['mornings'] }]);
    });
    for (const who of [adult(stranger), deviceOf(device)]) {
      await as(db, who, async () => {
        expect(await db.query('select child_id from public.child_support_profiles')).toEqual([]);
      });
    }
  });

  it('is removed with the child', async () => {
    await db.query('delete from public.child_profiles where id = $1', [child]);
    expect(await db.query('select 1 from public.child_support_profiles where child_id = $1', [child])).toEqual([]);
    expect(await db.query('select 1 from public.feeling_checkins where child_id = $1', [child])).toEqual([]);
  });
});

describe('signed-out visitors', () => {
  it('cannot read the new tables or save a profile', async () => {
    for (const table of ['feeling_checkins', 'child_support_profiles']) {
      expect(await errorCode(as(db, 'signed-out', () => db.query(`select 1 from public.${table}`))), table).toBe('42501');
    }
    expect(
      await errorCode(as(db, 'signed-out', () => db.query("select public.save_support_profile($1, '{}', '{}', '{}', '{}')", [randomUUID()]))),
    ).toBe('42501');
  });
});
