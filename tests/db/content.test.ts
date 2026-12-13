// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, emailOf, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';
import { contentProblems, reviewStages, type ContentKind } from '../../src/content/schema';
import { placeholderMission } from '../../src/content/placeholder';

// Week 6: versioned content with a four-stage review trail, daily plans, and record_activity.

let db: Db;
const staff: Record<string, string> = {};
let owner: string;
let helper: string;
let stranger: string;
let child: string;
let device: string;
let secondDevice: string;
let otherOwner: string;
let otherChild: string;
let otherDevice: string;
let unlinked: string;

const adult = (user: string, signedInSecondsAgo?: number): Actor => ({ user, signedInSecondsAgo });
const deviceOf = (user: string): Actor => ({ user, anonymous: true });
const body = placeholderMission.body;

const one = async <T>(who: Actor, sql: string, params: unknown[] = []) =>
  as(db, who, async () => (await db.query<{ r: T }>(sql, params))[0]!.r);

const submit = (who: string, id: string, content: unknown = body, kind: ContentKind = 'mission') =>
  one<string>(adult(who), 'select public.submit_content_version($1, $2, $3::jsonb) as r', [id, kind, JSON.stringify(content)]);
const review = (who: string, version: string, stage: string, decision = 'approved') =>
  one<string>(adult(who), 'select public.record_content_review($1, $2, $3) as r', [version, stage, decision]);
const approveAll = async (version: string) => {
  for (const stage of reviewStages) await review(staff[stage]!, version, stage);
};
const publish = (version: string, who = staff.admin!) =>
  as(db, adult(who), () => db.query('select public.publish_content_version($1)', [version]));
const statusOf = async (version: string) =>
  (await db.query<{ status: string; is_published: boolean }>(
    'select status, is_published from public.intervention_versions where id = $1',
    [version],
  ))[0]!;
const assign = (who: Actor, forChild: string, versions: string[]) =>
  one<string>(who, 'select public.assign_daily_plan($1, $2::uuid[]) as r', [forChild, versions]);
const activity = (who: Actor, assignment: string, type = 'completed', event = randomUUID(), at = new Date()) =>
  one<{ duplicate: boolean; completed: boolean; coins: number }>(
    who,
    'select public.record_activity($1, $2, $3, $4) as r',
    [event, assignment, type, at.toISOString()],
  );
const assignmentsOf = (plan: string) =>
  db.query<{ id: string; intervention_version_id: string }>(
    'select id, intervention_version_id from public.assignments where plan_id = $1 order by position',
    [plan],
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

// Published, approved versions shared by the plan and activity tests.
let missionA: string;
let missionB: string;

beforeAll(async () => {
  db = await openDb();
  const roles = {
    admin: 'admin',
    clinical: 'clinical_reviewer',
    safety: 'safety_reviewer',
    language: 'language_reviewer',
    accessibility: 'accessibility_reviewer',
  };
  for (const [name, role] of Object.entries(roles)) {
    staff[name] = await createUser(db);
    await db.query('insert into public.staff_roles (user_id, role) values ($1, $2)', [staff[name], role]);
  }
  ({ parent: owner, kid: child } = await makeFamily('Asha'));
  helper = await createUser(db);
  stranger = await createUser(db);
  const token = await one<string>(adult(owner), 'select public.create_invitation($1, $2) as r', [child, emailOf(helper)]);
  await as(db, adult(helper), () => db.query('select public.accept_invitation($1, $2)', [token, V]));
  device = await linkDevice(owner, child);
  secondDevice = await linkDevice(owner, child);
  ({ parent: otherOwner, kid: otherChild } = await makeFamily('Ravi'));
  otherDevice = await linkDevice(otherOwner, otherChild);
  unlinked = await createUser(db, { anonymous: true });

  missionA = await submit(staff.admin!, 'SHARED_MISSION_A');
  missionB = await submit(staff.admin!, 'SHARED_MISSION_B', { ...body, coins: 5 });
  for (const m of [missionA, missionB]) {
    await approveAll(m);
    await publish(m);
  }
}, 60_000);

afterAll(() => db?.close());

describe('content shape', () => {
  it('the database and the app agree on which content bodies are valid', async () => {
    const long = 'x'.repeat(81);
    const samples: [ContentKind, unknown, boolean][] = [
      ['mission', body, true],
      ['routine', { title: body.title, steps: body.steps, ageBands: ['5-6'] }, true],
      ['mission', { ...body, coins: 0 }, true],
      ['mission', { ...body, title: { en: 'Start' } }, false],
      ['mission', { ...body, title: { en: 'Start', ml: 'തുടങ്ങാം', fr: 'Commencer' } }, false],
      ['mission', { ...body, title: { en: '   ', ml: 'തുടങ്ങാം' } }, false],
      ['mission', { ...body, title: { en: long, ml: 'തുടങ്ങാം' } }, false],
      ['mission', { ...body, steps: [] }, false],
      ['mission', { ...body, steps: Array(9).fill(body.steps[0]) }, false],
      ['mission', { ...body, steps: ['Find your notebook'] }, false],
      ['mission', { ...body, ageBands: ['11-12'] }, false],
      ['mission', { ...body, ageBands: [] }, false],
      ['mission', { ...body, coins: 51 }, false],
      ['mission', { ...body, coins: 2.5 }, false],
      ['mission', { ...body, coins: '10' }, false],
      ['mission', { title: body.title, steps: body.steps, ageBands: body.ageBands }, false],
      ['routine', body, false],
      ['mission', { ...body, diagnosis: 'ADHD' }, false],
      ['mission', [body], false],
    ];
    for (const [kind, sample, valid] of samples) {
      const label = `${kind} ${JSON.stringify(sample).slice(0, 80)}`;
      expect(contentProblems(kind, sample).length === 0, `app: ${label}`).toBe(valid);
      const [row] = await db.query<{ ok: boolean }>('select private.valid_content($1, $2::jsonb) as ok', [
        kind,
        JSON.stringify(sample),
      ]);
      expect(row!.ok, `database: ${label}`).toBe(valid);
    }
  });
});

describe('submitting content', () => {
  it('only a content admin, recently signed in, can submit; versions count up and keep their kind', async () => {
    for (const who of [staff.clinical!, owner, stranger]) {
      expect(await errorCode(submit(who, 'SUBMIT_TEST')), who).toBe('42501');
    }
    expect(await errorCode(as(db, deviceOf(device), () => db.query("select public.submit_content_version('SUBMIT_TEST', 'mission', '{}'::jsonb)")))).toBe('42501');
    expect(await errorCode(as(db, 'signed-out', () => db.query("select public.submit_content_version('SUBMIT_TEST', 'mission', '{}'::jsonb)")))).toBe('42501');
    expect(
      await errorCode(
        one(adult(staff.admin!, 7200), 'select public.submit_content_version($1, $2, $3::jsonb) as r', ['SUBMIT_TEST', 'mission', JSON.stringify(body)]),
      ),
    ).toBe('P0005');

    const first = await submit(staff.admin!, 'SUBMIT_TEST');
    const second = await submit(staff.admin!, 'SUBMIT_TEST');
    const rows = await db.query<{ id: string; version: number; status: string }>(
      "select id, version, status from public.intervention_versions where intervention_id = 'SUBMIT_TEST' order by version",
    );
    expect(rows).toEqual([
      { id: first, version: 1, status: 'in_review' },
      { id: second, version: 2, status: 'in_review' },
    ]);
    expect(await errorCode(submit(staff.admin!, 'SUBMIT_TEST', { title: body.title, steps: body.steps, ageBands: ['5-6'] }, 'routine'))).toBe('22023');
    expect(await errorCode(submit(staff.admin!, 'lowercase_id'))).toBe('23514');
    expect(await errorCode(submit(staff.admin!, 'SUBMIT_TEST', { ...body, coins: 99 }))).toBe('23514');
  });
});

describe('reviewing content', () => {
  it('needs all four stages, each from a reviewer for that stage', async () => {
    const version = await submit(staff.admin!, 'REVIEW_TEST');
    expect(await errorCode(review(staff.clinical!, version, 'safety'))).toBe('42501');
    expect(await errorCode(review(staff.admin!, version, 'clinical'))).toBe('42501');
    expect(await errorCode(review(owner, version, 'clinical'))).toBe('42501');
    expect(await errorCode(review(staff.clinical!, version, 'marketing'))).toBe('22023');

    expect(await review(staff.clinical!, version, 'clinical')).toBe('in_review');
    expect(await errorCode(review(staff.clinical!, version, 'clinical'))).toBe('55000');
    expect(await review(staff.safety!, version, 'safety')).toBe('in_review');
    expect(await review(staff.language!, version, 'language')).toBe('in_review');
    expect(await statusOf(version)).toEqual({ status: 'in_review', is_published: false });
    expect(await review(staff.accessibility!, version, 'accessibility')).toBe('approved');
    expect((await statusOf(version)).status).toBe('approved');
    expect(await errorCode(review(staff.clinical!, version, 'clinical', 'changes_requested'))).toBe('55000');
  });

  it('nobody reviews content they submitted, even holding the stage role', async () => {
    const both = await createUser(db);
    await db.query("insert into public.staff_roles (user_id, role) values ($1, 'admin'), ($1, 'clinical_reviewer')", [both]);
    const version = await submit(both, 'OWN_REVIEW_TEST');
    expect(await errorCode(review(both, version, 'clinical'))).toBe('42501');
  });

  it('a requested change closes the version; the fix is a new version', async () => {
    const version = await submit(staff.admin!, 'CHANGES_TEST');
    await review(staff.clinical!, version, 'clinical');
    expect(await review(staff.safety!, version, 'safety', 'changes_requested')).toBe('changes_requested');
    expect(await errorCode(review(staff.language!, version, 'language'))).toBe('55000');
    expect(await errorCode(publish(version))).toBe('55000');
    const fix = await submit(staff.admin!, 'CHANGES_TEST');
    await approveAll(fix);
    expect((await statusOf(fix)).status).toBe('approved');
    expect((await statusOf(version)).status).toBe('changes_requested');
  });

  it('stale sign-ins must sign in again before reviewing', async () => {
    const version = await submit(staff.admin!, 'STALE_REVIEW_TEST');
    expect(
      await errorCode(one(adult(staff.clinical!, 7200), "select public.record_content_review($1, 'clinical', 'approved') as r", [version])),
    ).toBe('P0005');
  });

  it('content is frozen and reviews are append-only, even for the database owner', async () => {
    const version = await submit(staff.admin!, 'FROZEN_TEST');
    await review(staff.clinical!, version, 'clinical');
    const changed = JSON.stringify({ ...body, coins: 50 });
    expect(await errorCode(db.query('update public.intervention_versions set content = $2::jsonb where id = $1', [version, changed]))).toBe('42501');
    expect(await errorCode(db.query('delete from public.intervention_versions where id = $1', [version]))).toBe('42501');
    expect(await errorCode(db.query("update public.content_reviews set decision = 'changes_requested' where version_id = $1", [version]))).toBe('42501');
    expect(await errorCode(db.query('delete from public.content_reviews where version_id = $1', [version]))).toBe('42501');
    await approveAll2(version);
    expect(await errorCode(db.query("update public.intervention_versions set status = 'changes_requested' where id = $1", [version]))).toBe('55000');
  });

  it('no client can approve directly, read the trail directly or grant itself a staff role', async () => {
    const version = await submit(staff.admin!, 'DIRECT_TEST');
    for (const who of [staff.admin!, staff.clinical!, owner]) {
      const tries = [
        "update public.intervention_versions set status = 'approved', approved_at = now() where id = $1",
        "insert into public.content_reviews (version_id, stage, reviewer_id, decision) values ($1, 'clinical', auth.uid(), 'approved')",
        'select * from public.content_reviews where version_id = $1',
      ];
      for (const sql of tries) expect(await errorCode(as(db, adult(who), () => db.query(sql, [version]))), sql).toBe('42501');
      expect(await errorCode(as(db, adult(who), () => db.query("insert into public.staff_roles (user_id, role) values (auth.uid(), 'clinical_reviewer')")))).toBe('42501');
    }
    expect((await statusOf(version)).status).toBe('in_review');
  });
});

// Approves whatever stages are still open on a version.
async function approveAll2(version: string) {
  const done = await db.query<{ stage: string }>("select stage from public.content_reviews where version_id = $1 and decision = 'approved'", [version]);
  for (const stage of reviewStages) if (!done.some((d) => d.stage === stage)) await review(staff[stage]!, version, stage);
}

describe('publishing content', () => {
  it('publishes only approved versions, one per item, and rolls back by publishing an earlier one', async () => {
    const v1 = await submit(staff.admin!, 'PUBLISH_TEST');
    expect(await errorCode(publish(v1))).toBe('55000');
    await approveAll(v1);
    expect(await errorCode(publish(v1, staff.clinical!))).toBe('42501');
    expect(await errorCode(publish(v1, owner))).toBe('42501');
    await publish(v1);
    const v2 = await submit(staff.admin!, 'PUBLISH_TEST', { ...body, coins: 20 });
    await approveAll(v2);
    await publish(v2);
    expect([(await statusOf(v1)).is_published, (await statusOf(v2)).is_published]).toEqual([false, true]);
    await publish(v1);
    expect([(await statusOf(v1)).is_published, (await statusOf(v2)).is_published]).toEqual([true, false]);
    await as(db, adult(staff.admin!), () => db.query("select public.unpublish_content('PUBLISH_TEST')"));
    expect([(await statusOf(v1)).is_published, (await statusOf(v2)).is_published]).toEqual([false, false]);
    expect(await errorCode(as(db, adult(owner), () => db.query("select public.unpublish_content('PUBLISH_TEST')")))).toBe('42501');
  });

  it('families see only published content; staff see everything and the review trail', async () => {
    const draft = await submit(staff.admin!, 'VISIBILITY_TEST');
    await review(staff.clinical!, draft, 'clinical');
    const seen = (who: Actor) =>
      as(db, who, async () => (await db.query<{ id: string }>('select id from public.intervention_versions')).map((r) => r.id));
    for (const who of [adult(owner), adult(stranger)]) {
      const ids = await seen(who);
      expect(ids).toContain(missionA);
      expect(ids).not.toContain(draft);
    }
    // Since week 8 a device sees only content assigned to its child (tests/db/academy.test.ts).
    expect(await seen(deviceOf(device))).not.toContain(draft);
    expect(await seen(adult(staff.language!))).toContain(draft);
    expect(await errorCode(as(db, adult(owner), () => db.query('select created_by from public.intervention_versions')))).toBe('42501');

    const queue = (who: string) =>
      as(db, adult(who), () => db.query<{ id: string; mine: boolean; reviews: { stage: string; mine: boolean }[] }>('select * from public.content_review_queue()'));
    expect(await queue(owner)).toEqual([]);
    const row = (await queue(staff.clinical!)).find((r) => r.id === draft)!;
    expect(row.mine).toBe(false);
    expect(row.reviews).toMatchObject([{ stage: 'clinical', decision: 'approved', mine: true }]);
    expect((await queue(staff.admin!)).find((r) => r.id === draft)!.mine).toBe(true);
    expect(await as(db, adult(staff.safety!), async () => (await db.query<{ r: string[] }>('select public.my_staff_roles() as r'))[0]!.r)).toEqual(['safety_reviewer']);
    expect(await as(db, adult(owner), async () => (await db.query<{ r: string[] }>('select public.my_staff_roles() as r'))[0]!.r)).toEqual([]);
    // An anonymous device never counts as staff, even if its user id were listed.
    await db.query("insert into public.staff_roles (user_id, role) values ($1, 'admin')", [unlinked]);
    expect(await as(db, deviceOf(unlinked), async () => (await db.query<{ r: string[] }>('select public.my_staff_roles() as r'))[0]!.r)).toEqual([]);
    await db.query('delete from public.staff_roles where user_id = $1', [unlinked]);
  });
});

describe('daily plans', () => {
  it("a guardian sets today's plan in the family time zone; resending is a no-op, a change is a revision", async () => {
    const p1 = await assign(adult(owner), child, [missionA]);
    expect(await assign(adult(owner), child, [missionA])).toBe(p1);
    const p2 = await assign(adult(helper), child, [missionA, missionB]);
    expect(p2).not.toBe(p1);
    const plans = await db.query<{ id: string; revision: number; is_current: boolean; local_date: string; today: string }>(
      "select id, revision, is_current, local_date::text, (now() at time zone 'Asia/Kolkata')::date::text as today from public.daily_plans where child_id = $1 order by revision",
      [child],
    );
    expect(plans.map((p) => [p.id, p.revision, p.is_current])).toEqual([
      [p1, 1, false],
      [p2, 2, true],
    ]);
    expect(plans[0]!.local_date).toBe(plans[0]!.today);
    expect((await assignmentsOf(p2)).map((a) => a.intervention_version_id)).toEqual([missionA, missionB]);
  });

  it('accepts only one to six different approved, published activities', async () => {
    const draft = await submit(staff.admin!, 'UNAPPROVED_TEST');
    const approvedUnpublished = await submit(staff.admin!, 'UNPUBLISHED_TEST');
    await approveAll(approvedUnpublished);
    for (const versions of [[], [draft], [approvedUnpublished], [missionA, missionA], [randomUUID()], Array(7).fill(missionA)]) {
      expect(await errorCode(assign(adult(owner), child, versions)), JSON.stringify(versions)).toBe('22023');
    }
  });

  it("only the child's adults can set a plan", async () => {
    expect(await errorCode(assign(adult(stranger), child, [missionA]))).toBe('42501');
    expect(await errorCode(assign(adult(otherOwner), child, [missionA]))).toBe('42501');
    expect(await errorCode(assign(deviceOf(device), child, [missionA]))).toBe('42501');
    expect(await errorCode(assign('signed-out', child, [missionA]))).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query('insert into public.daily_plans (child_id, local_date, revision) values ($1, current_date, 99)', [child])))).toBe('42501');
  });

  it("a device sees its own child's plan and content, even after the content is unpublished", async () => {
    const version = await submit(staff.admin!, 'RETIRED_TEST');
    await approveAll(version);
    await publish(version);
    const plan = await assign(adult(owner), child, [missionA, version]);
    await as(db, adult(staff.admin!), () => db.query("select public.unpublish_content('RETIRED_TEST')"));
    const sees = (who: Actor, sql: string) => as(db, who, () => db.query<{ id: string }>(sql));
    expect((await sees(deviceOf(device), 'select id from public.daily_plans')).map((r) => r.id)).toContain(plan);
    expect((await sees(deviceOf(device), 'select id from public.intervention_versions')).map((r) => r.id)).toContain(version);
    expect((await sees(deviceOf(otherDevice), 'select id from public.daily_plans')).map((r) => r.id)).not.toContain(plan);
    expect((await sees(deviceOf(otherDevice), 'select id from public.intervention_versions')).map((r) => r.id)).not.toContain(version);
    expect(await sees(adult(stranger), 'select id from public.assignments')).toEqual([]);
    expect(await sees(deviceOf(unlinked), 'select id from public.assignments')).toEqual([]);
  });
});

describe('recording activity', () => {
  let missionAssignment: string;
  let otherAssignment: string;

  beforeAll(async () => {
    const plan = await assign(adult(owner), child, [missionB, missionA]);
    [missionAssignment, otherAssignment] = (await assignmentsOf(plan)).map((a) => a.id) as [string, string];
  });

  it('a completion earns its coins once, and a retried upload returns the same result', async () => {
    const event = randomUUID();
    expect(await activity(deviceOf(device), missionAssignment, 'started')).toEqual({ duplicate: false, completed: false, coins: 0 });
    expect(await activity(deviceOf(device), missionAssignment, 'completed', event)).toEqual({ duplicate: false, completed: true, coins: 5 });
    expect(await activity(deviceOf(device), missionAssignment, 'completed', event)).toEqual({ duplicate: true, completed: true, coins: 5 });
    const [events] = await db.query<{ n: number }>("select count(*)::int as n from public.activity_events where assignment_id = $1 and event_type = 'completed'", [missionAssignment]);
    expect(events!.n).toBe(1);
  });

  it('two devices completing the same mission earn its coins once', async () => {
    expect(await activity(deviceOf(secondDevice), missionAssignment, 'completed')).toEqual({ duplicate: true, completed: true, coins: 5 });
    const ledger = await db.query<{ amount: number }>('select amount from public.coin_ledger where child_id = $1', [child]);
    expect(ledger).toEqual([{ amount: 5 }]);
  });

  it('skipping or pausing is recorded without penalty and without coins', async () => {
    expect(await activity(deviceOf(device), otherAssignment, 'paused')).toEqual({ duplicate: false, completed: false, coins: 0 });
    expect(await activity(deviceOf(device), otherAssignment, 'skipped')).toEqual({ duplicate: false, completed: false, coins: 0 });
    const [sum] = await db.query<{ s: number }>('select coalesce(sum(amount), 0)::int as s from public.coin_ledger where child_id = $1', [child]);
    expect(sum!.s).toBe(5);
  });

  it("only the child's linked device records, and only for that child's assignments", async () => {
    expect(await errorCode(activity(deviceOf(otherDevice), otherAssignment))).toBe('42501');
    expect(await errorCode(activity(adult(owner), otherAssignment))).toBe('42501');
    expect(await errorCode(activity(deviceOf(unlinked), otherAssignment))).toBe('42501');
    expect(await errorCode(activity('signed-out', otherAssignment))).toBe('42501');
    expect(await errorCode(activity(deviceOf(device), randomUUID()))).toBe('42501');

    // Another child's event id cannot be replayed onto this child.
    const otherPlan = await assign(adult(otherOwner), otherChild, [missionA]);
    const [theirs] = await assignmentsOf(otherPlan);
    const event = randomUUID();
    await activity(deviceOf(otherDevice), theirs!.id, 'started', event);
    expect(await errorCode(activity(deviceOf(device), otherAssignment, 'started', event))).toBe('22023');
  });

  it('refuses unknown event types and implausible times', async () => {
    expect(await errorCode(activity(deviceOf(device), otherAssignment, 'won'))).toBe('23514');
    expect(await errorCode(activity(deviceOf(device), otherAssignment, 'started', randomUUID(), new Date(Date.now() - 40 * 86_400_000)))).toBe('22023');
    expect(await errorCode(activity(deviceOf(device), otherAssignment, 'started', randomUUID(), new Date(Date.now() + 3 * 86_400_000)))).toBe('22023');
  });

  it('nobody writes events or coins directly; the ledger is append-only and never below zero', async () => {
    expect(await errorCode(as(db, deviceOf(device), () => db.query("insert into public.activity_events (event_id, child_id, assignment_id, event_type, client_time) values (gen_random_uuid(), $1, $2, 'completed', now())", [child, otherAssignment])))).toBe('42501');
    expect(await errorCode(as(db, adult(owner), () => db.query("insert into public.coin_ledger (child_id, logical_key, amount, reason_code) values ($1, 'gift:' || gen_random_uuid(), 50, 'mission_completed')", [child])))).toBe('42501');
    expect(await errorCode(db.query('update public.coin_ledger set amount = 50 where child_id = $1', [child]))).toBe('42501');
    expect(await errorCode(db.query('delete from public.coin_ledger where child_id = $1', [child]))).toBe('42501');
    expect(await errorCode(db.query("insert into public.coin_ledger (child_id, logical_key, amount, reason_code) values ($1, 'spend:' || gen_random_uuid(), -6, 'mission_completed')", [child]))).toBe('23514');
  });

  it("the child's adults and device read activity and coins; others see nothing", async () => {
    const coins = (who: Actor) => as(db, who, () => db.query<{ child_id: string }>('select child_id, amount from public.coin_ledger'));
    expect((await coins(adult(owner))).length).toBeGreaterThan(0);
    expect((await coins(adult(helper))).length).toBeGreaterThan(0);
    expect((await coins(deviceOf(device))).every((r) => r.child_id === child)).toBe(true);
    expect(await coins(adult(stranger))).toEqual([]);
    expect((await coins(deviceOf(otherDevice))).some((r) => r.child_id === child)).toBe(false);
    const events = (who: Actor) => as(db, who, () => db.query('select event_id from public.activity_events where child_id = $1', [child]));
    expect((await events(adult(helper))).length).toBeGreaterThan(0);
    expect(await events(adult(stranger))).toEqual([]);
    expect(await events(deviceOf(otherDevice))).toEqual([]);
  });

  it("removing a child removes its plans, activity and coins, but keeps the content and its reviews", async () => {
    const [before] = await db.query<{ n: number }>('select count(*)::int as n from public.content_reviews');
    const plan = await assign(adult(otherOwner), otherChild, [missionB]);
    const [mine] = await assignmentsOf(plan);
    await activity(deviceOf(otherDevice), mine!.id, 'completed');
    await as(db, adult(otherOwner), () => db.query('select public.delete_child($1)', [otherChild]));
    for (const table of ['daily_plans', 'assignments', 'activity_events', 'coin_ledger']) {
      const [left] = await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where child_id = $1`, [otherChild]);
      expect(left!.n, table).toBe(0);
    }
    const [after] = await db.query<{ n: number }>('select count(*)::int as n from public.content_reviews');
    expect(after!.n).toBe(before!.n);
    expect((await statusOf(missionB)).status).toBe('approved');
  });
});
