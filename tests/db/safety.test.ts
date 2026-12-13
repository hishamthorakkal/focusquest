// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, emailOf, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';
import { reviewStages, type ContentKind } from '../../src/content/schema';
import { placeholderLesson, placeholderMission, placeholderOffline } from '../../src/content/placeholder';

// Week 10: the plan safety filter, pausing activities, and the signals behind the adaptation rules.

let db: Db;
const staff: Record<string, string> = {};
let owner: string;
let helper: string;
let stranger: string;
let child: string;
let device: string;
let mission: string;
let offline: string;
let lesson: string;
let youngOnly: string;

const adult = (user: string): Actor => ({ user });
const deviceOf = (user: string): Actor => ({ user, anonymous: true });
const one = async <T>(who: Actor, sql: string, params: unknown[] = []) =>
  as(db, who, async () => (await db.query<{ r: T }>(sql, params))[0]!.r);

async function publish(item: { interventionId: string; kind: ContentKind; body: unknown }) {
  const v = await one<string>(adult(staff.admin!), 'select public.submit_content_version($1, $2, $3::jsonb) as r', [item.interventionId, item.kind, JSON.stringify(item.body)]);
  for (const stage of reviewStages) await as(db, adult(staff[stage]!), () => db.query("select public.record_content_review($1, $2, 'approved')", [v, stage]));
  await as(db, adult(staff.admin!), () => db.query('select public.publish_content_version($1)', [v]));
  return v;
}
const assign = (who: Actor, versions: string[]) => one<string>(who, 'select public.assign_daily_plan($1, $2::uuid[]) as r', [child, versions]);
// A device asks for its own child's plan; an adult names the child.
const plan = (who: Actor) =>
  one<{ assignment: string; kind: string }[]>(who, 'select public.todays_plan($1) as r', [who === 'signed-out' || who.anonymous ? null : child]);
const pause = (who: Actor, days: number, reason = 'distress') => one<string>(who, 'select public.pause_activities($1, $2, $3) as r', [child, days, reason]);
const signals = (who: Actor) => one<Record<string, unknown>>(who, 'select public.adaptation_signals($1) as r', [child]);
const feel = (code: string, help: string | null = null) =>
  as(db, deviceOf(device), () => db.query('select public.record_feeling($1, $2, $3, now())', [randomUUID(), code, help]));

beforeAll(async () => {
  db = await openDb();
  for (const [name, role] of Object.entries({ admin: 'admin', clinical: 'clinical_reviewer', safety: 'safety_reviewer', language: 'language_reviewer', accessibility: 'accessibility_reviewer' })) {
    staff[name] = await createUser(db);
    await db.query('insert into public.staff_roles (user_id, role) values ($1, $2)', [staff[name], role]);
  }
  owner = await createUser(db);
  helper = await createUser(db);
  stranger = await createUser(db);
  child = await one<string>(adult(owner), "select public.create_child('Asha', '7-8', 'wild', $1) as r", [V]);
  const token = await one<string>(adult(owner), 'select public.create_invitation($1, $2) as r', [child, emailOf(helper)]);
  await as(db, adult(helper), () => db.query('select public.accept_invitation($1, $2)', [token, V]));
  device = await createUser(db, { anonymous: true });
  const code = await one<string>(adult(owner), 'select public.create_device_link($1) as r', [child]);
  await as(db, deviceOf(device), () => db.query('select public.link_child_device($1)', [code]));

  mission = await publish(placeholderMission);
  offline = await publish(placeholderOffline);
  lesson = await publish(placeholderLesson);
  youngOnly = await publish({ ...placeholderMission, interventionId: 'YOUNG_ONLY', body: { ...placeholderMission.body, ageBands: ['5-6'] } });
}, 60_000);

afterAll(() => db?.close());

describe('plan safety filter', () => {
  it('assigns only child activities made for the child’s age band', async () => {
    expect(await errorCode(assign(adult(owner), [lesson]))).toBe('22023');
    expect(await errorCode(assign(adult(owner), [mission, youngOnly]))).toBe('22023');
    await assign(adult(owner), [mission, offline]);
    expect((await plan(deviceOf(device))).map((p) => p.kind)).toEqual(['mission', 'offline']);
  });
});

describe('pausing activities', () => {
  it('hides planned activities from the device and blocks new plans until resumed; adults still see the plan', async () => {
    const today = await one<string>(adult(owner), "select to_char(public.family_today($1), 'YYYY-MM-DD') as r", [child]);
    const until = await pause(adult(helper), 3);
    expect(new Date(until).toISOString().slice(0, 10)).toBe(new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10));
    expect(await plan(deviceOf(device))).toEqual([]);
    expect(await plan(adult(owner))).toHaveLength(2);
    expect(await errorCode(assign(adult(owner), [mission]))).toBe('55000');
    // Routines and feelings keep working.
    await feel('calm');

    await as(db, adult(owner), () => db.query('select public.resume_activities($1)', [child]));
    expect(await plan(deviceOf(device))).toHaveLength(2);
    await assign(adult(owner), [mission]);
  });

  it('a pause that has ended no longer applies', async () => {
    await pause(adult(owner), 1, 'tired');
    await db.query('update public.child_activity_pauses set paused_until = paused_until - 1 where child_id = $1', [child]);
    expect(await plan(deviceOf(device))).toHaveLength(1);
    expect((await signals(adult(owner))).pausedUntil).toBeNull();
  });

  it('only the child’s adults pause, for 1-14 days, with a coded reason', async () => {
    expect(await errorCode(pause(adult(owner), 0))).toBe('22023');
    expect(await errorCode(pause(adult(owner), 15))).toBe('22023');
    expect(await errorCode(pause(adult(owner), 2, 'naughty'))).toBe('23514');
    expect(await errorCode(pause(adult(stranger), 2))).toBe('42501');
    expect(await errorCode(pause(deviceOf(device), 2))).toBe('42501');
    expect(await errorCode(as(db, deviceOf(device), () => db.query('select public.resume_activities($1)', [child])))).toBe('42501');
    expect(await as(db, deviceOf(device), () => db.query('select * from public.child_activity_pauses'))).toEqual([]);
    expect(await as(db, adult(stranger), () => db.query('select * from public.child_activity_pauses'))).toEqual([]);
  });
});

describe('adaptation signals', () => {
  it('counts coded feelings, activity and routines for the child’s adults only', async () => {
    await feel('worried', 'adult');
    await feel('cross');
    await feel('tired');
    // Two check-ins on an earlier day, as if recorded then.
    await db.query("update public.feeling_checkins set server_time = now() - interval '2 days' where feeling_code = 'cross' and child_id = $1", [child]);
    await db.query("insert into public.feeling_checkins (id, child_id, feeling_code, client_time, server_time) values ($1, $2, 'worried', now(), now() - interval '9 days')", [randomUUID(), child]);

    const [a] = await db.query<{ id: string }>(
      'select a.id from public.assignments a join public.daily_plans d on d.id = a.plan_id where d.child_id = $1 and d.is_current',
      [child],
    );
    for (const type of ['started', 'paused', 'paused', 'completed']) {
      await as(db, deviceOf(device), () => db.query('select public.record_activity($1, $2, $3, now())', [randomUUID(), a!.id, type]));
    }

    const s = await signals(adult(helper));
    expect(s.feelings7).toEqual({ checkins: 4, worried: 1, cross: 1, tired: 1, distressDays: 2, askedForAdult: 1 });
    expect(s.activity14).toEqual({ planned: 1, completed: 1, paused: 2, skipped: 0, digitalCompleted: 1, offlinePlanned: 0, offlineConfirmed: 0 });
    expect(s.routineDays7).toBe(0);
    expect(typeof s.today).toBe('string');

    expect(await errorCode(signals(adult(stranger)))).toBe('42501');
    expect(await errorCode(signals(deviceOf(device)))).toBe('42501');
    expect(await errorCode(signals('signed-out'))).toBe('42501');
  });

  it('pauses go when the child is deleted', async () => {
    await pause(adult(owner), 2);
    await as(db, adult(owner), () => db.query('select public.delete_child($1)', [child]));
    const [row] = await db.query<{ n: number }>('select count(*)::int as n from public.child_activity_pauses where child_id = $1', [child]);
    expect(row!.n).toBe(0);
  });
});
