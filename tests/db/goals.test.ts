// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, emailOf, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';
import { inRange, metricCodes, metrics } from '../../src/features/progress/metrics';

// Week 9: functional goals and observations, adults only.

let db: Db;
let owner: string;
let helper: string;
let stranger: string;
let child: string;
let device: string;

const adult = (user: string): Actor => ({ user });
const deviceOf = (user: string): Actor => ({ user, anonymous: true });
const one = async <T>(who: Actor, sql: string, params: unknown[] = []) =>
  as(db, who, async () => (await db.query<{ r: T }>(sql, params))[0]!.r);

const saveGoal = (who: Actor, g: { id?: string | null; child?: string; metric?: string; moment?: string; target?: number | null; status?: string; version?: number | null }) =>
  one<{ id: string; version: number }>(who, 'select public.save_goal($1, $2, $3, $4, $5, $6, $7) as r', [
    g.id ?? null,
    g.child ?? child,
    g.metric ?? 'initiationMinutes',
    g.moment ?? 'homework',
    g.target ?? null,
    g.status ?? 'active',
    g.version ?? null,
  ]);
const today = async () => one<string>(adult(owner), "select to_char(public.family_today($1), 'YYYY-MM-DD') as r", [child]);
const daysBefore = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const observe = (who: Actor, goal: string, date: string, value: number, opts: { id?: string; context?: string | null; replace?: boolean } = {}) =>
  as(db, who, () =>
    db.query('select public.record_observation($1, $2, $3::date, $4, $5, $6)', [opts.id ?? randomUUID(), goal, date, value, opts.context ?? null, opts.replace ?? false]),
  );

beforeAll(async () => {
  db = await openDb();
  owner = await createUser(db);
  helper = await createUser(db);
  stranger = await createUser(db);
  child = await one<string>(adult(owner), "select public.create_child('Asha', '7-8', 'wild', $1) as r", [V]);
  const token = await one<string>(adult(owner), 'select public.create_invitation($1, $2) as r', [child, emailOf(helper)]);
  await as(db, adult(helper), () => db.query('select public.accept_invitation($1, $2)', [token, V]));
  device = await createUser(db, { anonymous: true });
  const code = await one<string>(adult(owner), 'select public.create_device_link($1) as r', [child]);
  await as(db, deviceOf(device), () => db.query('select public.link_child_device($1)', [code]));
}, 60_000);

afterAll(() => db?.close());

describe('measures', () => {
  it('the database and the app agree on every measure’s range', async () => {
    for (const metric of metricCodes) {
      const { min, max } = metrics[metric];
      for (const value of [min - 1, min, max, max + 1]) {
        const [row] = await db.query<{ ok: boolean }>('select private.metric_range_ok($1, $2) as ok', [metric, value]);
        expect(row!.ok, `${metric} ${value}`).toBe(inRange(metric, value));
      }
    }
    const [unknown] = await db.query<{ ok: boolean }>("select private.metric_range_ok('happiness', 1) as ok");
    expect(unknown!.ok).toBe(false);
  });
});

describe('goals', () => {
  it('any of the child’s adults sets goals; at most two are active; versions stop silent overwrites', async () => {
    const first = await saveGoal(adult(owner), { target: 5 });
    expect(first.version).toBe(1);
    const second = await saveGoal(adult(helper), { metric: 'comfortableEnding', moment: 'screenEnd' });
    expect(await errorCode(saveGoal(adult(owner), { metric: 'reminders' }))).toBe('P0001');
    // Pausing one frees a place.
    const paused = await saveGoal(adult(helper), { id: second.id, metric: 'comfortableEnding', moment: 'screenEnd', status: 'paused', version: 1 });
    expect(paused.version).toBe(2);
    const third = await saveGoal(adult(owner), { metric: 'reminders' });
    expect(await errorCode(saveGoal(adult(owner), { id: second.id, metric: 'comfortableEnding', moment: 'screenEnd', status: 'active', version: 2 }))).toBe('P0001');

    // A stale copy is refused; so is changing what the goal measures.
    expect(await errorCode(saveGoal(adult(helper), { id: first.id, target: 3, version: 0 }))).toBe('P0007');
    expect(await errorCode(saveGoal(adult(owner), { id: first.id, metric: 'reminders', target: 3, version: 1 }))).toBe('22023');
    expect(await saveGoal(adult(owner), { id: first.id, target: 3, version: 1 })).toEqual({ id: first.id, version: 2 });

    await saveGoal(adult(owner), { id: third.id, metric: 'reminders', status: 'ended', version: 1 });
    const rows = await as(db, adult(helper), () => db.query('select metric, target, status from public.functional_goals order by created_at'));
    expect(rows).toEqual([
      { metric: 'initiationMinutes', target: 3, status: 'active' },
      { metric: 'comfortableEnding', target: null, status: 'paused' },
      { metric: 'reminders', target: null, status: 'ended' },
    ]);
  });

  it('refuses unknown codes, out-of-range targets, strangers and devices', async () => {
    // Saved as ended so the two-active limit does not get in the way.
    expect(await errorCode(saveGoal(adult(owner), { metric: 'happiness', status: 'ended' }))).toBe('23514');
    expect(await errorCode(saveGoal(adult(owner), { moment: 'school', status: 'ended' }))).toBe('23514');
    expect(await errorCode(saveGoal(adult(owner), { target: 121, status: 'ended' }))).toBe('23514');
    expect(await errorCode(saveGoal(adult(owner), { status: 'archived' }))).toBe('23514');
    expect(await errorCode(saveGoal(adult(stranger), { status: 'ended' }))).toBe('42501');
    expect(await errorCode(saveGoal(deviceOf(device), { status: 'ended' }))).toBe('42501');
    expect(await errorCode(saveGoal('signed-out', { status: 'ended' }))).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query("insert into public.functional_goals (child_id, metric, moment) values ($1, 'reminders', 'homework')", [child])))).toBe('42501');
  });
});

describe('observations', () => {
  let goal: string;
  let day: string;

  beforeAll(async () => {
    const [g] = await db.query<{ id: string }>("select id from public.functional_goals where child_id = $1 and metric = 'initiationMinutes'", [child]);
    goal = g!.id;
    day = await today();
  });

  it('records one value per goal and day, within range, for today and the 13 days before', async () => {
    await observe(adult(owner), goal, day, 12, { context: 'tired' });
    await observe(adult(helper), goal, daysBefore(day, 13), 15);
    expect(await errorCode(observe(adult(owner), goal, daysBefore(day, 14), 15))).toBe('22023');
    expect(await errorCode(observe(adult(owner), goal, daysBefore(day, -1), 15))).toBe('22023');
    expect(await errorCode(observe(adult(owner), goal, daysBefore(day, 1), 121))).toBe('22023');
    expect(await errorCode(observe(adult(owner), goal, daysBefore(day, 1), -1))).toBe('22023');
    expect(await errorCode(observe(adult(owner), goal, daysBefore(day, 1), 5, { context: 'grumpy' }))).toBe('23514');

    // A second value for the same day is refused unless the adult chose to correct it.
    expect(await errorCode(observe(adult(helper), goal, day, 8))).toBe('23505');
    await observe(adult(helper), goal, day, 8, { replace: true });
    const rows = await as(db, adult(owner), () => db.query('select value, context from public.functional_observations where observed_on = $1', [day]));
    expect(rows).toEqual([{ value: 8, context: null }]);
  });

  it('a retried save with the same id changes nothing', async () => {
    const id = randomUUID();
    await observe(adult(owner), goal, daysBefore(day, 2), 20, { id });
    await observe(adult(owner), goal, daysBefore(day, 2), 20, { id });
    await observe(adult(owner), goal, daysBefore(day, 2), 30, { id, replace: true });
    const rows = await as(db, adult(owner), () => db.query('select value from public.functional_observations where observed_on = $1', [daysBefore(day, 2)]));
    expect(rows).toEqual([{ value: 20 }]);
  });

  it('only active goals take observations; any adult can delete one', async () => {
    const [paused] = await db.query<{ id: string }>("select id from public.functional_goals where child_id = $1 and status = 'paused'", [child]);
    expect(await errorCode(observe(adult(owner), paused!.id, day, 1))).toBe('22023');
    const [row] = await as(db, adult(owner), () => db.query<{ id: string }>('select id from public.functional_observations where observed_on = $1', [daysBefore(day, 2)]));
    expect(await errorCode(as(db, adult(stranger), () => db.query('select public.delete_observation($1)', [row!.id])))).toBe('42501');
    await as(db, adult(helper), () => db.query('select public.delete_observation($1)', [row!.id]));
    expect(await as(db, adult(owner), () => db.query('select 1 from public.functional_observations where id = $1', [row!.id]))).toEqual([]);
  });

  it('are hidden from strangers and the child’s device, and cannot be written directly', async () => {
    for (const who of [adult(stranger), deviceOf(device)]) {
      expect(await as(db, who, () => db.query('select * from public.functional_goals'))).toEqual([]);
      expect(await as(db, who, () => db.query('select * from public.functional_observations'))).toEqual([]);
    }
    expect(await errorCode(observe(adult(stranger), goal, day, 3, { replace: true }))).toBe('42501');
    expect(await errorCode(observe(deviceOf(device), goal, day, 3, { replace: true }))).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query('update public.functional_observations set value = 1')))).toBe('42501');
    // A device learns nothing from the family's date helper either.
    expect(await one(deviceOf(device), 'select public.family_today($1) as r', [child])).toBeNull();
  });

  it('go when the child is deleted', async () => {
    await as(db, adult(owner), () => db.query('select public.delete_child($1)', [child]));
    const [counts] = await db.query<{ g: number; o: number }>(
      'select (select count(*)::int from public.functional_goals where child_id = $1) as g, (select count(*)::int from public.functional_observations where child_id = $1) as o',
      [child],
    );
    expect(counts).toEqual({ g: 0, o: 0 });
  });
});
