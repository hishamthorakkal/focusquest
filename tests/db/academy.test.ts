// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, emailOf, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';
import { contentProblems, reviewStages, type ContentKind } from '../../src/content/schema';
import { placeholderLesson, placeholderMission, placeholderOffline } from '../../src/content/placeholder';

// Week 8: Parent Academy lessons and progress, offline practice confirmed by an adult, and devices
// seeing only the content assigned to their child.

let db: Db;
const staff: Record<string, string> = {};
let owner: string;
let helper: string;
let stranger: string;
let child: string;
let device: string;
let lesson: string;
let offline: string;
let mission: string;

const adult = (user: string): Actor => ({ user });
const deviceOf = (user: string): Actor => ({ user, anonymous: true });
const one = async <T>(who: Actor, sql: string, params: unknown[] = []) =>
  as(db, who, async () => (await db.query<{ r: T }>(sql, params))[0]!.r);

async function publishContent(item: { interventionId: string; kind: ContentKind; body: unknown }, publish = true) {
  const v = await one<string>(adult(staff.admin!), 'select public.submit_content_version($1, $2, $3::jsonb) as r', [
    item.interventionId,
    item.kind,
    JSON.stringify(item.body),
  ]);
  for (const stage of reviewStages) await as(db, adult(staff[stage]!), () => db.query("select public.record_content_review($1, $2, 'approved')", [v, stage]));
  if (publish) await as(db, adult(staff.admin!), () => db.query('select public.publish_content_version($1)', [v]));
  return v;
}
const confirm = (who: Actor, assignment: string) =>
  one<{ coins: number; earnedNow: boolean }>(who, 'select public.confirm_offline_practice($1) as r', [assignment]);
const progress = (who: Actor, version: string, status: string, practice: string | null = null) =>
  as(db, who, () => db.query('select public.save_lesson_progress($1, $2, $3)', [version, status, practice]));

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

  lesson = await publishContent(placeholderLesson);
  offline = await publishContent(placeholderOffline);
  mission = await publishContent(placeholderMission);
}, 60_000);

afterAll(() => db?.close());

describe('content shape for lessons and offline practice', () => {
  it('the database and the app agree', async () => {
    const l = placeholderLesson.body;
    const o = placeholderOffline.body;
    const samples: [ContentKind, unknown, boolean][] = [
      ['lesson', l, true],
      ['offline', o, true],
      ['lesson', { ...l, week: 0 }, false],
      ['lesson', { ...l, week: 13 }, false],
      ['lesson', { ...l, week: 4.5 }, false],
      ['lesson', { ...l, practice: { en: 'Try it' } }, false],
      ['lesson', { title: l.title, steps: l.steps, ageBands: l.ageBands, week: 4 }, false],
      ['lesson', { ...l, coins: 5 }, false],
      ['offline', { ...o, coins: 51 }, false],
      ['offline', { title: o.title, steps: o.steps, ageBands: o.ageBands }, false],
      ['offline', { ...o, week: 2 }, false],
      ['mission', { ...placeholderMission.body, practice: l.practice }, false],
    ];
    for (const [kind, sample, valid] of samples) {
      const label = `${kind} ${JSON.stringify(sample).slice(0, 80)}`;
      expect(contentProblems(kind, sample).length === 0, `app: ${label}`).toBe(valid);
      const [row] = await db.query<{ ok: boolean }>('select private.valid_content($1, $2::jsonb) as ok', [kind, JSON.stringify(sample)]);
      expect(row!.ok, `database: ${label}`).toBe(valid);
    }
  });
});

describe('who sees published content', () => {
  it('adults see published lessons and activities; a device sees only what is assigned to its child', async () => {
    const seen = (who: Actor) =>
      as(db, who, async () => (await db.query<{ id: string }>('select id from public.intervention_versions')).map((r) => r.id));
    expect(await seen(adult(owner))).toEqual(expect.arrayContaining([lesson, offline, mission]));
    expect(await seen(deviceOf(device))).toEqual([]);
    await as(db, adult(owner), () => db.query('select public.assign_daily_plan($1, $2::uuid[])', [child, [offline]]));
    expect(await seen(deviceOf(device))).toEqual([offline]);
  });
});

describe('offline practice', () => {
  let assignment: string;

  beforeAll(async () => {
    const plan = await one<string>(adult(owner), 'select public.assign_daily_plan($1, $2::uuid[]) as r', [child, [offline, mission]]);
    const rows = await db.query<{ id: string }>('select id from public.assignments where plan_id = $1 order by position', [plan]);
    assignment = rows[0]!.id;
  });

  it('the child saying it is done earns nothing until an adult confirms', async () => {
    const result = await one<{ completed: boolean; coins: number }>(
      deviceOf(device),
      "select public.record_activity($1, $2, 'completed', now()) as r",
      [randomUUID(), assignment],
    );
    expect(result).toMatchObject({ completed: true, coins: 0 });
    type Item = { kind: string; completed: boolean; confirmed: boolean };
    const before = await one<Item[]>(adult(owner), 'select public.todays_plan($1) as r', [child]);
    expect(before[0]).toMatchObject({ kind: 'offline', completed: true, confirmed: false });

    expect(await confirm(adult(helper), assignment)).toEqual({ coins: 10, earnedNow: true });
    expect(await confirm(adult(owner), assignment)).toEqual({ coins: 10, earnedNow: false });
    const ledger = await db.query<{ amount: number; reason_code: string }>('select amount, reason_code from public.coin_ledger where child_id = $1', [child]);
    expect(ledger).toEqual([{ amount: 10, reason_code: 'offline_practice' }]);
    expect((await one<Item[]>(deviceOf(device), 'select public.todays_plan() as r'))[0]).toMatchObject({ confirmed: true });
  });

  it('an adult can confirm practice the child never tapped, and it counts as done', async () => {
    const { parent, kid } = await (async () => {
      const p = await createUser(db);
      const k = await one<string>(adult(p), "select public.create_child('Ravi', '7-8', 'robo', $1) as r", [V]);
      return { parent: p, kid: k };
    })();
    const plan = await one<string>(adult(parent), 'select public.assign_daily_plan($1, $2::uuid[]) as r', [kid, [offline]]);
    const [a] = await db.query<{ id: string }>('select id from public.assignments where plan_id = $1', [plan]);
    expect(await confirm(adult(parent), a!.id)).toEqual({ coins: 10, earnedNow: true });
    const [done] = await db.query<{ n: number }>("select count(*)::int as n from public.activity_events where assignment_id = $1 and event_type = 'completed'", [a!.id]);
    expect(done!.n).toBe(1);
    expect(await errorCode(confirm(adult(owner), a!.id))).toBe('42501');
  });

  it('only the child’s adults confirm, only offline practice, and only within a week', async () => {
    expect(await errorCode(confirm(deviceOf(device), assignment))).toBe('42501');
    expect(await errorCode(confirm(adult(stranger), assignment))).toBe('42501');
    expect(await errorCode(confirm('signed-out', assignment))).toBe('42501');
    const [missionAssignment] = await db.query<{ id: string }>(
      'select a.id from public.assignments a join public.daily_plans d on d.id = a.plan_id where d.child_id = $1 and d.is_current and a.intervention_version_id = $2',
      [child, mission],
    );
    expect(await errorCode(confirm(adult(owner), missionAssignment!.id))).toBe('22023');

    // A plan from ten days ago, as if made then.
    const [old] = await db.query<{ id: string }>(
      "insert into public.daily_plans (child_id, local_date, revision, is_current) values ($1, current_date - 10, 1, true) returning id",
      [child],
    );
    const [oldAssignment] = await db.query<{ id: string }>(
      'insert into public.assignments (plan_id, child_id, intervention_version_id, position) values ($1, $2, $3, 1) returning id',
      [old!.id, child, offline],
    );
    expect(await errorCode(confirm(adult(owner), oldAssignment!.id))).toBe('22023');
  });

  it('a mission still earns its own coins on the device', async () => {
    const [missionAssignment] = await db.query<{ id: string }>(
      'select a.id from public.assignments a join public.daily_plans d on d.id = a.plan_id where d.child_id = $1 and d.is_current and a.intervention_version_id = $2',
      [child, mission],
    );
    const result = await one<{ coins: number }>(deviceOf(device), "select public.record_activity($1, $2, 'completed', now()) as r", [randomUUID(), missionAssignment!.id]);
    expect(result.coins).toBe(10);
  });
});

describe('Parent Academy progress', () => {
  it('records each adult’s own progress and a coded note on the practice; completed stays completed', async () => {
    await progress(adult(owner), lesson, 'started');
    await progress(adult(owner), lesson, 'completed', 'tried');
    await progress(adult(owner), lesson, 'started');
    await progress(adult(owner), lesson, 'started', null);
    const rows = await as(db, adult(owner), () => db.query('select status, practice_result from public.parent_lesson_progress'));
    expect(rows).toEqual([{ status: 'completed', practice_result: 'tried' }]);
    await progress(adult(owner), lesson, 'completed', 'hard');
    expect(await as(db, adult(owner), () => db.query('select practice_result from public.parent_lesson_progress'))).toEqual([{ practice_result: 'hard' }]);
  });

  it('is private to each adult', async () => {
    await progress(adult(helper), lesson, 'started');
    expect(await as(db, adult(helper), () => db.query('select status from public.parent_lesson_progress'))).toEqual([{ status: 'started' }]);
    expect(await as(db, adult(stranger), () => db.query('select * from public.parent_lesson_progress'))).toEqual([]);
    expect(await as(db, deviceOf(device), () => db.query('select * from public.parent_lesson_progress'))).toEqual([]);
    expect(await errorCode(as(db, adult(stranger), () => db.query("insert into public.parent_lesson_progress (parent_id, lesson_version_id, status) values (auth.uid(), $1, 'completed')", [lesson])))).toBe('42501');
  });

  it('refuses devices, unknown codes, non-lessons and unpublished lessons not already started', async () => {
    expect(await errorCode(progress(deviceOf(device), lesson, 'started'))).toBe('42501');
    expect(await errorCode(progress('signed-out', lesson, 'started'))).toBe('42501');
    expect(await errorCode(progress(adult(owner), lesson, 'mastered'))).toBe('23514');
    expect(await errorCode(progress(adult(owner), lesson, 'completed', 'failed'))).toBe('23514');
    expect(await errorCode(progress(adult(owner), offline, 'started'))).toBe('22023');
    const unpublished = await publishContent({ ...placeholderLesson, interventionId: 'UNPUBLISHED_LESSON' }, false);
    expect(await errorCode(progress(adult(owner), unpublished, 'started'))).toBe('22023');
    // An adult who already started a lesson can finish it after a newer version replaces it.
    await as(db, adult(staff.admin!), () => db.query("select public.unpublish_content('PLACEHOLDER_LESSON_CLEAR_INSTRUCTIONS')"));
    await progress(adult(helper), lesson, 'completed');
    expect(await errorCode(progress(adult(stranger), lesson, 'started'))).toBe('22023');
  });
});
