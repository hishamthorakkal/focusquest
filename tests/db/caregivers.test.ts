// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createUser, emailOf, errorCode, openDb, type Actor, type Db } from './db';
import { PRIVACY_NOTICE_VERSION as V } from '../../src/features/auth/policy';

// Week 3: consent, owner-only changes, caregiver invitations, the guardian list and removing a child.
// Error codes are listed at the top of supabase/migrations/20261213130000_consent_and_caregivers.sql.

let db: Db;
let owner: string;
let helper: string; // will become a caregiver
let stranger: string; // another family
let device: string;

const who = (user: string, extra: Partial<Exclude<Actor, 'signed-out'>> = {}): Actor => ({ user, ...extra });

async function newChild(by: string, nickname = 'Asha') {
  return as(db, who(by), async () => {
    const [row] = await db.query<{ id: string }>("select public.create_child($1, '7-8', 'wild', $2) as id", [nickname, V]);
    return row!.id;
  });
}

async function invite(by: string, child: string, email: string) {
  return as(db, who(by), async () => {
    const [row] = await db.query<{ token: string }>('select public.create_invitation($1, $2) as token', [child, email]);
    return row!.token;
  });
}

const accept = (user: string, token: string, version = V) =>
  as(db, who(user), () => db.query('select public.accept_invitation($1, $2) as child', [token, version]));

beforeAll(async () => {
  db = await openDb();
  owner = await createUser(db);
  helper = await createUser(db);
  stranger = await createUser(db);
  device = await createUser(db, { anonymous: true });
}, 60_000);

afterAll(() => db?.close());

describe('consent', () => {
  it('the server and the app agree on the privacy notice version', async () => {
    const [row] = await db.query<{ v: string }>('select private.current_policy_version() as v');
    expect(row?.v).toBe(V);
  });

  it('after the notice changes, the owner agrees again before inviting or linking devices', async () => {
    const child = await newChild(owner, 'Mira');
    // As if this child had been added under the earlier notice.
    await db.query("update public.consent_records set policy_version = '2026-12-13-draft' where child_id = $1", [child]);
    const link = () => errorCode(as(db, who(owner), () => db.query('select public.create_device_link($1)', [child])));
    expect(await errorCode(invite(owner, child, emailOf(stranger)))).toBe('P0003');
    expect(await link()).toBe('P0003');
    // Agreeing to an outdated version does not count.
    expect(await errorCode(as(db, who(owner), () => db.query('select public.record_consent($1, $2)', [child, '2026-12-13-draft'])))).toBe('P0003');
    await as(db, who(owner), () => db.query('select public.record_consent($1, $2)', [child, V]));
    expect(await link()).toBe('no error');
    const versions = await as(db, who(owner), async () =>
      (await db.query<{ v: string }>('select policy_version as v from public.consent_records where child_id = $1 order by created_at', [child])).map((r) => r.v));
    // The earlier agreement stays on record next to the new one.
    expect(versions).toEqual(['2026-12-13-draft', V]);
  });

  it('a child can only be added with agreement to the current notice', async () => {
    const attempt = (version: string | null) =>
      errorCode(as(db, who(owner), () => db.query("select public.create_child('Ravi', '7-8', 'wild', $1)", [version])));
    expect(await attempt(null)).toBe('P0003');
    expect(await attempt('2020-01-01')).toBe('P0003');
  });

  it("records the owner's agreement, visible to them and no one else, and not writable", async () => {
    const child = await newChild(owner);
    await as(db, who(owner), async () => {
      expect(await db.query('select child_id, role, policy_version from public.consent_records where child_id = $1', [child])).toEqual([
        { child_id: child, role: 'owner', policy_version: V },
      ]);
    });
    await as(db, who(stranger), async () => {
      expect(await db.query('select id from public.consent_records where child_id = $1', [child])).toEqual([]);
    });
    const forged = as(db, who(stranger), () =>
      db.query("insert into public.consent_records (guardian_id, child_id, role, policy_version) values ($1, $2, 'owner', $3)", [stranger, child, V]),
    );
    expect(await errorCode(forged)).toBe('42501');
  });
});

describe('inviting a caregiver', () => {
  let child: string;
  let token: string;

  beforeAll(async () => {
    child = await newChild(owner, 'Meera');
    token = await invite(owner, child, `  ${emailOf(helper).toUpperCase()} `);
  });

  it('gives the owner a long random one-time token and stores only its hash', async () => {
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const [row] = await db.query<{ token_hash: string; invitee_email: string }>(
      'select token_hash, invitee_email from public.caregiver_invitations where child_id = $1',
      [child],
    );
    expect(row?.token_hash).not.toContain(token);
    expect(row?.invitee_email).toBe(emailOf(helper));
  });

  it('lets the owner see the invitation but never its token hash', async () => {
    await as(db, who(owner), async () => {
      const rows = await db.query('select invitee_email, status from public.caregiver_invitations where child_id = $1', [child]);
      expect(rows).toEqual([{ invitee_email: emailOf(helper), status: 'pending' }]);
    });
    expect(await errorCode(as(db, who(owner), () => db.query('select token_hash from public.caregiver_invitations')))).toBe('42501');
    await as(db, who(stranger), async () => {
      expect(await db.query('select id from public.caregiver_invitations')).toEqual([]);
    });
  });

  it('refuses the link to anyone signed in with a different email, and to child devices', async () => {
    expect(await errorCode(accept(stranger, token))).toBe('P0002');
    expect(await errorCode(as(db, who(device, { anonymous: true }), () => db.query('select public.accept_invitation($1, $2)', [token, V])))).toBe('42501');
    const [row] = await db.query<{ status: string }>('select status from public.caregiver_invitations where child_id = $1', [child]);
    expect(row?.status).toBe('pending');
  });

  it('needs agreement to the current notice to accept', async () => {
    expect(await errorCode(accept(helper, token, 'old'))).toBe('P0003');
  });

  it('makes the invited adult a caregiver who can see but not change the child', async () => {
    const [result] = await accept(helper, token);
    expect(result).toEqual({ child });
    await as(db, who(helper), async () => {
      expect(await db.query('select nickname from public.child_profiles where id = $1', [child])).toEqual([{ nickname: 'Meera' }]);
      expect(await db.query('select role from public.parent_child_access where child_id = $1', [child])).toEqual([{ role: 'caregiver' }]);
      expect(await db.query("update public.child_profiles set nickname = 'Changed' where id = $1 returning id", [child])).toEqual([]);
      expect(await db.query('select role, policy_version from public.consent_records where child_id = $1', [child])).toEqual([
        { role: 'caregiver', policy_version: V },
      ]);
    });
  });

  it('erases the email once accepted and cannot be used again', async () => {
    const [row] = await db.query('select status, invitee_email from public.caregiver_invitations where child_id = $1', [child]);
    expect(row).toEqual({ status: 'accepted', invitee_email: null });
    expect(await errorCode(accept(helper, token))).toBe('P0002');
  });

  it('only the owner can invite, and only with a valid email someone new', async () => {
    const attempt = (user: string, email: string, extra = {}) =>
      errorCode(as(db, who(user, extra), () => db.query('select public.create_invitation($1, $2)', [child, email])));
    expect(await attempt(helper, 'someone@example.test')).toBe('42501');
    expect(await attempt(stranger, 'someone@example.test')).toBe('42501');
    expect(await attempt(device, 'someone@example.test', { anonymous: true })).toBe('42501');
    expect(await attempt(owner, 'not-an-email')).toBe('22023');
    expect(await attempt(owner, emailOf(owner))).toBe('P0004');
    expect(await attempt(owner, emailOf(helper))).toBe('P0004');
  });

  it('records invitations in the audit log without the email', async () => {
    const rows = await db.query<{ action: string }>(
      "select action from public.audit_logs where resource_type = 'caregiver_invitation' and actor_id = any($1) order by id",
      [[owner, helper]],
    );
    expect(rows.map((r) => r.action)).toEqual(['invitation.create', 'invitation.accept']);
    const [{ columns }] = (await db.query<{ columns: string[] }>(
      "select array_agg(column_name::text) as columns from information_schema.columns where table_schema = 'public' and table_name = 'audit_logs'",
    )) as [{ columns: string[] }];
    expect(columns.some((c) => c.includes('email'))).toBe(false);
  });
});

describe('invitations that should no longer work', () => {
  let child: string;
  beforeAll(async () => {
    child = await newChild(owner, 'Nila');
  });

  it('an expired invitation is refused and its email erased', async () => {
    const token = await invite(owner, child, 'late@example.test');
    await db.query("update public.caregiver_invitations set expires_at = now() - interval '1 minute' where invitee_email = 'late@example.test'");
    const late = await createUser(db);
    await db.query('update auth.users set email = $1 where id = $2', ['late@example.test', late]);
    // The JWT email comes from the claims; make this user's claims carry the invited address.
    expect(await errorCode(acceptAs(late, 'late@example.test', token))).toBe('P0002');
    // The refused call rolled back; the next successful invitation activity erases the email.
    await invite(owner, child, 'next@example.test');
    const rows = await db.query("select status, invitee_email from public.caregiver_invitations where child_id = $1 and status <> 'pending'", [child]);
    expect(rows).toEqual([{ status: 'expired', invitee_email: null }]);
  });

  it('a revoked invitation is refused, and only the owner can revoke', async () => {
    const token = await invite(owner, child, emailOf(stranger));
    const [row] = await db.query<{ id: string }>("select id from public.caregiver_invitations where child_id = $1 and invitee_email = $2", [child, emailOf(stranger)]);
    expect(await errorCode(as(db, who(stranger), () => db.query('select public.revoke_invitation($1)', [row!.id])))).toBe('42501');
    await as(db, who(owner), () => db.query('select public.revoke_invitation($1)', [row!.id]));
    expect(await errorCode(accept(stranger, token))).toBe('P0002');
  });

  it('inviting the same email again replaces the earlier link', async () => {
    const first = await invite(owner, child, emailOf(stranger));
    const second = await invite(owner, child, emailOf(stranger));
    expect(await errorCode(accept(stranger, first))).toBe('P0002');
    expect(await errorCode(accept(stranger, second))).toBe('no error');
    await as(db, who(stranger), () => db.query('select public.remove_guardian($1, $2)', [child, stranger]));
  });

  it('allows at most 5 pending invitations per child', async () => {
    const fresh = await newChild(owner, 'Diya');
    for (let i = 0; i < 5; i++) await invite(owner, fresh, `pending${i}@example.test`);
    expect(await errorCode(invite(owner, fresh, 'sixth@example.test'))).toBe('P0001');
  });
});

// accept_invitation with an explicit email claim, for users whose address is not the default.
async function acceptAs(user: string, email: string, token: string) {
  await db.exec('begin');
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: user, role: 'authenticated', is_anonymous: false, email }),
    ]);
    await db.exec('set local role authenticated');
    await db.query('select public.accept_invitation($1, $2)', [token, V]);
    await db.exec('commit');
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}

describe('the guardian list and removing a caregiver', () => {
  let child: string;
  beforeAll(async () => {
    child = await newChild(owner, 'Tara');
    await accept(helper, await invite(owner, child, emailOf(helper)));
  });

  const list = (user: string) => as(db, who(user), () => db.query('select role, email, is_me from public.child_guardians($1)', [child]));

  it('shows the owner every email, a caregiver only their own, and other families nothing', async () => {
    expect(await list(owner)).toEqual([
      { role: 'owner', email: emailOf(owner), is_me: true },
      { role: 'caregiver', email: emailOf(helper), is_me: false },
    ]);
    expect(await list(helper)).toEqual([
      { role: 'owner', email: null, is_me: false },
      { role: 'caregiver', email: emailOf(helper), is_me: true },
    ]);
    expect(await errorCode(list(stranger))).toBe('42501');
  });

  it('a caregiver cannot remove the owner, and other families cannot remove anyone', async () => {
    expect(await errorCode(as(db, who(helper), () => db.query('select public.remove_guardian($1, $2)', [child, owner])))).toBe('42501');
    expect(await errorCode(as(db, who(stranger), () => db.query('select public.remove_guardian($1, $2)', [child, helper])))).toBe('42501');
  });

  it('the owner removes a caregiver, who then sees nothing and keeps no consent record', async () => {
    await as(db, who(owner), () => db.query('select public.remove_guardian($1, $2)', [child, helper]));
    await as(db, who(helper), async () => {
      expect(await db.query('select id from public.child_profiles where id = $1', [child])).toEqual([]);
    });
    expect(await db.query('select id from public.consent_records where child_id = $1 and guardian_id = $2', [child, helper])).toEqual([]);
  });
});

describe('removing a child', () => {
  let child: string;
  beforeAll(async () => {
    child = await newChild(owner, 'Kavi');
    await accept(helper, await invite(owner, child, emailOf(helper)));
    await invite(owner, child, 'waiting@example.test');
  });

  const remove = (user: string, extra = {}) => errorCode(as(db, who(user, extra), () => db.query('select public.delete_child($1)', [child])));

  it('caregivers and other families cannot remove the child', async () => {
    expect(await remove(helper)).toBe('42501');
    expect(await remove(stranger)).toBe('42501');
  });

  it('the owner must have signed in with their password in the last 10 minutes', async () => {
    expect(await remove(owner, { signedInSecondsAgo: 11 * 60 })).toBe('P0005');
    // A token refresh is not a sign-in.
    const refreshed = async () => {
      await db.exec('begin');
      try {
        const now = Math.floor(Date.now() / 1000);
        await db.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({
            sub: owner, role: 'authenticated', is_anonymous: false, email: emailOf(owner),
            amr: [{ method: 'token_refresh', timestamp: now }, { method: 'password', timestamp: now - 3600 }],
          }),
        ]);
        await db.exec('set local role authenticated');
        await db.query('select public.delete_child($1)', [child]);
        await db.exec('commit');
      } catch (error) {
        await db.exec('rollback');
        throw error;
      }
    };
    expect(await errorCode(refreshed())).toBe('P0005');
  });

  it('removes the child with every access link, consent record and invitation', async () => {
    expect(await remove(owner)).toBe('no error');
    for (const table of ['child_profiles where id', 'parent_child_access where child_id', 'consent_records where child_id', 'caregiver_invitations where child_id']) {
      expect(await db.query(`select 1 from public.${table} = $1`, [child]), table).toEqual([]);
    }
    const [entry] = await db.query('select action, resource_type from public.audit_logs where resource_id = $1 order by id desc limit 1', [child]);
    expect(entry).toEqual({ action: 'child.delete', resource_type: 'child_profile' });
  });
});

describe('signed-out visitors', () => {
  it('cannot read the new tables or call any of the new functions', async () => {
    for (const table of ['consent_records', 'caregiver_invitations']) {
      expect(await errorCode(as(db, 'signed-out', () => db.query(`select 1 from public.${table}`))), table).toBe('42501');
    }
    const id = '00000000-0000-0000-0000-000000000000';
    const calls: [string, unknown[]][] = [
      ['select public.record_consent($1, $2)', [id, V]],
      ['select public.create_invitation($1, $2)', [id, 'x@example.test']],
      ['select public.accept_invitation($1, $2)', ['x', V]],
      ['select public.revoke_invitation($1)', [id]],
      ['select * from public.child_guardians($1)', [id]],
      ['select public.remove_guardian($1, $2)', [id, id]],
      ['select public.delete_child($1)', [id]],
    ];
    for (const [sql, params] of calls) {
      expect(await errorCode(as(db, 'signed-out', () => db.query(sql, params))), sql).toBe('42501');
    }
  });
});
