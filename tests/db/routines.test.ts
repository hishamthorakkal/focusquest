// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, emailOf, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';
import { routineNames, routineStepCodes, starterRoutines } from '../../src/features/routines/codes';
import { reviewStages } from '../../src/content/schema';
import { placeholderMission, placeholderScreenEnd } from '../../src/content/placeholder';

// Week 7: families' own routines, routine ticks from the child's device, and today's plan.

let db: Db;
let owner: string;
let helper: string;
let stranger: string;
let child: string;
let device: string;
let secondDevice: string;
let otherOwner: string;
let otherChild: string;
let otherDevice: string;

const adult = (user: string): Actor => ({ user });
const deviceOf = (user: string): Actor => ({ user, anonymous: true });

const one = async <T>(who: Actor, sql: string, params: unknown[] = []) =>
  as(db, who, async () => (await db.query<{ r: T }>(sql, params))[0]!.r);

const save = (who: Actor, forChild: string, name: string, steps: string[], routine: string | null = null, version: number | null = null) =>
  one<{ id: string; version: number }>(who, 'select public.save_child_routine($1, $2, $3, $4, $5) as r', [routine, forChild, name, steps, version]);
const tick = (who: Actor, routine: string, step: string, done = true, event = randomUUID()) =>
  one<{ done: string[]; completed: boolean; coins: number; earnedNow: boolean }>(
    who,
    'select public.record_routine_step($1, $2, $3, $4, $5) as r',
    [event, routine, step, done, new Date().toISOString()],
  );

async function makeFamily(nickname: string) {
  const parent = await createUser(db);
  const kid = await one<string>(adult(parent), "select public.create_child($1, '7-8', 'wild', $2) as r", [nickname, V]);
  return { parent, kid };
}
async function linkDevice(parent: string, kid: string) {
  const user = await createUser(db, { anonymous: true });
  const code = await one<string>(adult(parent), 'select public.create_device_link($1) as r', [kid]);
  await as(db, deviceOf(user), () => db.query('select public.link_child_device($1)', [code]));
  return user;
}

beforeAll(async () => {
  db = await openDb();
  ({ parent: owner, kid: child } = await makeFamily('Asha'));
  helper = await createUser(db);
  stranger = await createUser(db);
  const token = await one<string>(adult(owner), 'select public.create_invitation($1, $2) as r', [child, emailOf(helper)]);
  await as(db, adult(helper), () => db.query('select public.accept_invitation($1, $2)', [token, V]));
  device = await linkDevice(owner, child);
  secondDevice = await linkDevice(owner, child);
  ({ parent: otherOwner, kid: otherChild } = await makeFamily('Ravi'));
  otherDevice = await linkDevice(otherOwner, otherChild);
}, 60_000);

afterAll(() => db?.close());

describe('family routines', () => {
  it('accepts every routine name, step and starter routine the app offers', async () => {
    for (const name of routineNames) {
      const saved = await save(adult(owner), child, name, starterRoutines[name]).catch(() => null);
      expect(saved, name).not.toBeNull();
      await as(db, adult(owner), () => db.query('select public.delete_child_routine($1)', [saved!.id]));
    }
    for (let i = 0; i < routineStepCodes.length; i += 10) {
      const saved = await save(adult(owner), child, 'morning', routineStepCodes.slice(i, i + 10));
      await as(db, adult(owner), () => db.query('select public.delete_child_routine($1)', [saved.id]));
    }
  });

  it('refuses free text, repeats, empty and overlong routines', async () => {
    expect(await errorCode(save(adult(owner), child, 'morning', ['Brush teeth with Meera']))).toBe('23514');
    expect(await errorCode(save(adult(owner), child, 'Saturday plans', ['wake']))).toBe('23514');
    expect(await errorCode(save(adult(owner), child, 'morning', []))).toBe('23514');
    expect(await errorCode(save(adult(owner), child, 'morning', routineStepCodes.slice(0, 11)))).toBe('23514');
    expect(await errorCode(save(adult(owner), child, 'morning', ['wake', 'wake']))).toBe('22023');
  });

  it("any of the child's adults can edit; a stale version is refused rather than overwritten", async () => {
    const created = await save(adult(owner), child, 'homework', starterRoutines.homework);
    expect(created.version).toBe(1);
    const edited = await save(adult(helper), child, 'homework', ['clearSpace', 'openBook'], created.id, 1);
    expect(edited).toEqual({ id: created.id, version: 2 });
    expect(await errorCode(save(adult(owner), child, 'homework', ['tryOne'], created.id, 1))).toBe('P0007');
    const [row] = await db.query<{ steps: string[] }>('select steps from public.child_routines where id = $1', [created.id]);
    expect(row!.steps).toEqual(['clearSpace', 'openBook']);
    await as(db, adult(owner), () => db.query('select public.delete_child_routine($1)', [created.id]));
  });

  it('only the child’s adults can create, edit or delete routines', async () => {
    const created = await save(adult(owner), child, 'bedtime', starterRoutines.bedtime);
    for (const who of [adult(stranger), adult(otherOwner), deviceOf(device)]) {
      expect(await errorCode(save(who, child, 'bedtime', ['story']))).toBe('42501');
      expect(await errorCode(save(who, child, 'bedtime', ['story'], created.id, 1))).toBe('42501');
      expect(await errorCode(as(db, who, () => db.query('select public.delete_child_routine($1)', [created.id])))).toBe('42501');
    }
    // Another family's routine cannot be edited through one's own child.
    expect(await errorCode(save(adult(otherOwner), otherChild, 'bedtime', ['story'], created.id, 1))).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query("update public.child_routines set steps = '{wake}' where id = $1", [created.id])))).toBe('42501');
    await as(db, adult(owner), () => db.query('select public.delete_child_routine($1)', [created.id]));
  });

  it('caps the number of routines per child', async () => {
    const { parent, kid } = await makeFamily('Cap');
    for (let i = 0; i < 12; i++) await save(adult(parent), kid, 'morning', ['wake']);
    expect(await errorCode(save(adult(parent), kid, 'morning', ['wake']))).toBe('P0001');
  });
});

describe('ticking routine steps', () => {
  let morning: string;

  beforeAll(async () => {
    morning = (await save(adult(owner), child, 'screenEnd', starterRoutines.screenEnd)).id;
  });

  it('records ticks for today; completing the routine earns coins once, and unticking keeps them', async () => {
    const steps = starterRoutines.screenEnd;
    expect(await tick(deviceOf(device), morning, steps[1]!)).toEqual({ done: [steps[1]], completed: false, coins: 0, earnedNow: false });
    const results = [];
    for (const step of steps) results.push(await tick(deviceOf(device), morning, step));
    expect(results.map((r) => r.earnedNow)).toEqual([false, false, false, true]);
    const all = await one<{ done: string[]; completed: boolean; coins: number }>(
      deviceOf(device),
      'select public.todays_routines() as r',
    ).then((list) => (list as unknown as { id: string; done: string[] }[]).find((r) => r.id === morning)!);
    expect(all.done).toEqual(steps);
    expect(await tick(deviceOf(device), morning, steps[0]!, false)).toEqual({ done: steps.slice(1), completed: false, coins: 3, earnedNow: false });
    expect(await tick(deviceOf(device), morning, steps[0]!)).toEqual({ done: steps, completed: true, coins: 3, earnedNow: false });
    const ledger = await db.query<{ amount: number; logical_key: string }>("select amount, logical_key from public.coin_ledger where child_id = $1 and reason_code = 'routine_completed'", [child]);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.logical_key).toMatch(new RegExp(`^routine:${morning}:\\d{4}-\\d{2}-\\d{2}$`));
  });

  it('a second device ticking the same step adds nothing, and a retried tick is harmless', async () => {
    const event = randomUUID();
    const steps = starterRoutines.screenEnd;
    await tick(deviceOf(secondDevice), morning, steps[2]!, true, event);
    await tick(deviceOf(secondDevice), morning, steps[2]!, true, event);
    const [count] = await db.query<{ n: number }>('select count(*)::int as n from public.routine_completions where routine_id = $1', [morning]);
    expect(count!.n).toBe(steps.length);
  });

  it("only the child's device ticks, only that child's routines and their steps", async () => {
    expect(await errorCode(tick(deviceOf(otherDevice), morning, 'deviceAway'))).toBe('42501');
    expect(await errorCode(tick(adult(owner), morning, 'deviceAway'))).toBe('42501');
    expect(await errorCode(tick('signed-out', morning, 'deviceAway'))).toBe('42501');
    expect(await errorCode(tick(deviceOf(device), morning, 'bath'))).toBe('22023');
    expect(await errorCode(tick(deviceOf(device), randomUUID(), 'bath'))).toBe('42501');
    expect(
      await errorCode(as(db, deviceOf(device), () => db.query("insert into public.routine_completions (event_id, child_id, routine_id, local_date, step_code, client_time) values (gen_random_uuid(), $1, $2, current_date, 'bath', now())", [child, morning]))),
    ).toBe('42501');
  });

  it("adults and the child's device read routines; others see nothing", async () => {
    const seen = (who: Actor) => as(db, who, async () => (await db.query<{ id: string }>('select id from public.child_routines')).map((r) => r.id));
    expect(await seen(adult(helper))).toContain(morning);
    expect(await seen(deviceOf(device))).toContain(morning);
    expect(await seen(adult(stranger))).toEqual([]);
    expect(await seen(deviceOf(otherDevice))).not.toContain(morning);
    expect(await one(adult(stranger), 'select public.todays_routines($1) as r', [child])).toEqual([]);
    expect(await one(deviceOf(otherDevice), 'select public.todays_routines($1) as r', [child])).toEqual([]);
    expect((await one<unknown[]>(adult(helper), 'select public.todays_routines($1) as r', [child])).length).toBeGreaterThan(0);
  });
});

describe("today's plan", () => {
  it("returns today's activities with approved content for the device and the child's adults only", async () => {
    const staff: Record<string, string> = {};
    for (const [name, role] of Object.entries({ admin: 'admin', clinical: 'clinical_reviewer', safety: 'safety_reviewer', language: 'language_reviewer', accessibility: 'accessibility_reviewer' })) {
      staff[name] = await createUser(db);
      await db.query('insert into public.staff_roles (user_id, role) values ($1, $2)', [staff[name], role]);
    }
    const versions: string[] = [];
    for (const item of [placeholderMission, placeholderScreenEnd]) {
      const v = await one<string>(adult(staff.admin!), 'select public.submit_content_version($1, $2, $3::jsonb) as r', [item.interventionId, item.kind, JSON.stringify(item.body)]);
      for (const stage of reviewStages) await as(db, adult(staff[stage]!), () => db.query("select public.record_content_review($1, $2, 'approved')", [v, stage]));
      await as(db, adult(staff.admin!), () => db.query('select public.publish_content_version($1)', [v]));
      versions.push(v);
    }
    expect(await one(deviceOf(device), 'select public.todays_plan() as r')).toEqual([]);
    await as(db, adult(owner), () => db.query('select public.assign_daily_plan($1, $2::uuid[])', [child, versions]));

    type Item = { assignment: string; interventionId: string; content: { title: { en: string } }; completed: boolean };
    const plan = await one<Item[]>(deviceOf(device), 'select public.todays_plan() as r');
    expect(plan.map((p) => [p.interventionId, p.completed])).toEqual([
      ['PLACEHOLDER_TASK_START', false],
      ['PLACEHOLDER_SCREEN_END', false],
    ]);
    expect(plan[1]!.content.title.en).toBe('Switching off kindly');
    await as(db, deviceOf(device), () => db.query("select public.record_activity(gen_random_uuid(), $1, 'completed', now())", [plan[0]!.assignment]));
    expect((await one<Item[]>(adult(helper), 'select public.todays_plan($1) as r', [child])).map((p) => p.completed)).toEqual([true, false]);
    // A device always gets its own child's plan, whatever it asks for.
    expect((await one<Item[]>(deviceOf(device), 'select public.todays_plan($1) as r', [otherChild])).length).toBe(2);
    expect(await one(deviceOf(otherDevice), 'select public.todays_plan($1) as r', [child])).toEqual([]);
    expect(await one(adult(stranger), 'select public.todays_plan($1) as r', [child])).toEqual([]);
    expect(await one(adult(otherOwner), 'select public.todays_plan($1) as r', [child])).toEqual([]);
  });

  it('removing a child removes its routines and ticks', async () => {
    const { parent, kid } = await makeFamily('Gone');
    const phone = await linkDevice(parent, kid);
    const routine = (await save(adult(parent), kid, 'morning', ['wake', 'shoes'])).id;
    await tick(deviceOf(phone), routine, 'wake');
    await tick(deviceOf(phone), routine, 'shoes');
    await as(db, adult(parent), () => db.query('select public.delete_child($1)', [kid]));
    for (const table of ['child_routines', 'routine_completions', 'coin_ledger']) {
      const [left] = await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where child_id = $1`, [kid]);
      expect(left!.n, table).toBe(0);
    }
  });
});
