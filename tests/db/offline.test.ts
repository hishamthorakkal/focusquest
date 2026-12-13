// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';
import { reviewStages, type ContentKind } from '../../src/content/schema';
import { placeholderMission } from '../../src/content/placeholder';

// Week 11: uploads that arrive late from an offline device, two devices for one child, and the
// "last connected" time adults see for each device.

let db: Db;
const staff: Record<string, string> = {};
let owner: string;
let stranger: string;
let child: string;
let laptop: string;
let tablet: string;
let routine: string;

const hour = 3_600_000;
const adult = (user: string): Actor => ({ user });
const deviceOf = (user: string): Actor => ({ user, anonymous: true });
const one = async <T>(who: Actor, sql: string, params: unknown[] = []) =>
  as(db, who, async () => (await db.query<{ r: T }>(sql, params))[0]!.r);
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const tick = (who: string, step: string, at: string, done = true, event = randomUUID()) =>
  one<{ done: string[]; completed: boolean; earnedNow: boolean }>(deviceOf(who), 'select public.record_routine_step($1, $2, $3, $4, $5) as r', [event, routine, step, done, at]);
const activity = (who: string, assignment: string, at: string, event = randomUUID()) =>
  one<{ duplicate: boolean; completed: boolean; coins: number }>(deviceOf(who), "select public.record_activity($1, $2, 'completed', $3) as r", [event, assignment, at]);
const seen = (who: Actor) => as(db, who, () => db.query('select public.device_seen()'));
// As text, to the microsecond.
const lastSeen = async (device: string) =>
  (await db.query<{ t: string | null }>('select last_seen_at::text as t from public.child_device_sessions where device_user_id = $1', [device]))[0]!.t;
const days = async () =>
  (await db.query<{ d: string }>("select to_char(local_date, 'YYYY-MM-DD') as d from public.routine_completions where routine_id = $1 order by 1", [routine])).map((r) => r.d);
const familyDay = async (offset: number) =>
  (await db.query<{ d: string }>("select to_char(private.family_today($1) + $2::int, 'YYYY-MM-DD') as d", [child, offset]))[0]!.d;

async function publish(interventionId: string) {
  const kind: ContentKind = 'mission';
  const v = await one<string>(adult(staff.admin!), 'select public.submit_content_version($1, $2, $3::jsonb) as r', [interventionId, kind, JSON.stringify(placeholderMission.body)]);
  for (const stage of reviewStages) await as(db, adult(staff[stage]!), () => db.query("select public.record_content_review($1, $2, 'approved')", [v, stage]));
  await as(db, adult(staff.admin!), () => db.query('select public.publish_content_version($1)', [v]));
  return v;
}
async function linkDevice() {
  const user = await createUser(db, { anonymous: true });
  const code = await one<string>(adult(owner), 'select public.create_device_link($1) as r', [child]);
  await as(db, deviceOf(user), () => db.query('select public.link_child_device($1)', [code]));
  return user;
}

beforeAll(async () => {
  db = await openDb();
  for (const [name, role] of Object.entries({ admin: 'admin', clinical: 'clinical_reviewer', safety: 'safety_reviewer', language: 'language_reviewer', accessibility: 'accessibility_reviewer' })) {
    staff[name] = await createUser(db);
    await db.query('insert into public.staff_roles (user_id, role) values ($1, $2)', [staff[name], role]);
  }
  owner = await createUser(db);
  stranger = await createUser(db);
  child = await one<string>(adult(owner), "select public.create_child('Asha', '7-8', 'wild', $1) as r", [V]);
  laptop = await linkDevice();
  tablet = await linkDevice();
  routine = (await one<{ id: string }>(adult(owner), "select public.save_child_routine(null, $1, 'morning', '{wake,brushTeeth}', null) as r", [child])).id;
}, 60_000);

afterAll(() => db?.close());

describe('routine ticks uploaded late', () => {
  it('count for the day they were made, with that day’s coins', async () => {
    await tick(laptop, 'wake', ago(24 * hour));
    const late = await tick(laptop, 'brushTeeth', ago(24 * hour));
    expect(late.completed).toBe(true);
    expect(late.earnedNow).toBe(true);
    // Today's routine is still to do, and earns its own coins.
    expect((await tick(laptop, 'wake', ago(0))).completed).toBe(false);
    expect(await days()).toEqual([await familyDay(-1), await familyDay(-1), await familyDay(0)].sort());
    const keys = (await db.query<{ k: string }>("select logical_key as k from public.coin_ledger where child_id = $1 and reason_code = 'routine_completed'", [child])).map((r) => r.k);
    expect(keys).toEqual([`routine:${routine}:${await familyDay(-1)}`]);
  });

  it('refuses ticks older than yesterday, and never files one under tomorrow', async () => {
    const before = await days();
    expect(await errorCode(tick(laptop, 'brushTeeth', ago(3 * 24 * hour)))).toBe('22023');
    expect(await days()).toEqual(before);
    // A device clock running ahead: counted as now.
    await tick(laptop, 'brushTeeth', new Date(Date.now() + 20 * hour).toISOString());
    expect(await days()).toEqual([...before, await familyDay(0)].sort());
  });

  it('an untick uploaded late removes the tick from its own day only', async () => {
    await tick(laptop, 'wake', ago(24 * hour), false);
    const rows = await db.query<{ d: string }>(
      "select to_char(local_date, 'YYYY-MM-DD') as d from public.routine_completions where routine_id = $1 and step_code = 'wake'",
      [routine],
    );
    expect(rows.map((r) => r.d)).toEqual([await familyDay(0)]);
  });
});

describe('two devices for one child', () => {
  it('both devices’ activities count; the same activity from both earns coins once', async () => {
    const a = await publish('OFFLINE_A');
    const b = await publish('OFFLINE_B');
    await as(db, adult(owner), () => db.query('select public.assign_daily_plan($1, $2::uuid[])', [child, [a, b]]));
    const plan = await one<{ assignment: string }[]>(deviceOf(laptop), 'select public.todays_plan(null) as r');
    const [first, second] = plan.map((p) => p.assignment);
    // Laptop did A offline an hour ago; tablet did B and then A as well, both online.
    expect((await activity(tablet, second!, ago(0))).duplicate).toBe(false);
    expect((await activity(tablet, first!, ago(0))).duplicate).toBe(false);
    const laptopEvent = randomUUID();
    const late = await activity(laptop, first!, ago(hour), laptopEvent);
    expect(late.completed).toBe(true);
    // Sending the same upload again changes nothing.
    expect((await activity(laptop, first!, ago(hour), laptopEvent)).duplicate).toBe(true);
    const coins = await db.query<{ k: string }>("select logical_key as k from public.coin_ledger where child_id = $1 and reason_code = 'mission_completed'", [child]);
    expect(coins.map((c) => c.k).sort()).toEqual([`assignment:${first}`, `assignment:${second}`].sort());
  });
});

describe('last connected', () => {
  it('a device records when it reached the server, and its adults can read it', async () => {
    expect(await lastSeen(laptop)).toBeNull();
    await seen(deviceOf(laptop));
    const first = await lastSeen(laptop);
    expect(first).not.toBeNull();
    // At most once every five minutes.
    await seen(deviceOf(laptop));
    expect(await lastSeen(laptop)).toBe(first);
    const read = (who: Actor) => as(db, who, async () => (await db.query<{ t: unknown }>('select last_seen_at as t from public.child_device_sessions where child_id = $1 and last_seen_at is not null', [child])).length);
    expect(await read(adult(owner))).toBe(1);
    expect(await read(adult(stranger))).toBe(0);
  });

  it('only a linked device can report in; nobody can set the time directly', async () => {
    for (const who of [adult(owner), adult(stranger), 'signed-out' as const]) expect(await errorCode(seen(who))).toBe('42501');
    expect(await errorCode(as(db, deviceOf(tablet), () => db.query("update public.child_device_sessions set last_seen_at = now() - interval '9 days'")))).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query("update public.child_device_sessions set last_seen_at = null")))).toBe('42501');
  });

  it('a revoked device’s waiting uploads are refused', async () => {
    const [session] = await db.query<{ id: string }>('select id from public.child_device_sessions where device_user_id = $1', [tablet]);
    await as(db, adult(owner), () => db.query('select public.revoke_child_device($1)', [session!.id]));
    expect(await errorCode(tick(tablet, 'wake', ago(hour)))).toBe('42501');
    expect(await errorCode(as(db, deviceOf(tablet), () => db.query("select public.record_feeling($1, 'happy', null, now())", [randomUUID()])))).toBe('42501');
    expect(await errorCode(seen(deviceOf(tablet)))).toBe('42501');
  });
});
