import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';
import { PRIVACY_NOTICE_VERSION } from '../../src/features/auth/policy';

type Row = Record<string, unknown>;
type RpcResult = { data?: unknown; error?: { code: string; message: string } | null };

// A stand-in for the Supabase client: tables answer select/eq/order/maybeSingle from fixed rows,
// and each RPC answers from a handler. Only the calls the screens make are modelled.
function fakeClient({
  email = 'parent@example.test',
  signedIn = true,
  tables = {} as Record<string, Row[]>,
  rpcs = {} as Record<string, (args: Row) => RpcResult>,
  passwordOk = true,
} = {}) {
  const session = signedIn ? { user: { id: 'me', email } } : null;
  const from = vi.fn((table: string) => {
    const filters: [string, unknown][] = [];
    const rows = () => (tables[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => (filters.push([column, value]), query),
      gte: () => query,
      order: () => query,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => void) => resolve({ data: rows(), error: null }),
    };
    return query;
  });
  const rpc = vi.fn(async (name: string, args: Row) => ({ data: null, error: null, ...(rpcs[name]?.(args) ?? {}) }));
  const auth = {
    getSession: vi.fn(async () => ({ data: { session } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signInWithPassword: vi.fn(async () => ({ error: passwordOk ? null : { message: 'Invalid login credentials' } })),
    signOut: vi.fn(async () => ({ error: null })),
  };
  return { client: { auth, rpc, from } as unknown as SupabaseClient, auth, rpc };
}

const childId = 'child-1';
const child = { id: childId, nickname: 'Meera', age_band: '7-8', theme: 'wild' };
const ownerView = [
  { parent_id: 'me', role: 'owner', email: 'parent@example.test', is_me: true },
  { parent_id: 'helper', role: 'caregiver', email: 'helper@example.test', is_me: false },
];
const caregiverView = [
  { parent_id: 'owner', role: 'owner', email: null, is_me: false },
  { parent_id: 'me', role: 'caregiver', email: 'parent@example.test', is_me: true },
];
const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString();

const render = (path: string, client: SupabaseClient) => renderAt(path, initialRewardsState, client);

describe('adding a child', () => {
  it('needs the guardian to agree to the privacy notice first', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient();
    render('/account', client);
    await user.type(await screen.findByLabelText(/Nickname/), 'Ravi');
    await user.click(screen.getByRole('button', { name: 'Add child' }));
    expect(screen.getByRole('alert')).toHaveTextContent('tick the box');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('links each child to its own page', async () => {
    const { client } = fakeClient({ tables: { child_profiles: [child] } });
    render('/account', client);
    expect(await screen.findByRole('link', { name: 'Meera · 7-8 years' })).toHaveAttribute('href', `/account/child/${childId}`);
  });
});

describe('after the privacy notice changes', () => {
  it("asks on the child's page to agree to the new version, and records it", async () => {
    const user = userEvent.setup();
    const consent = [{ child_id: childId, policy_version: '2026-12-13-draft' }];
    const { client, rpc } = fakeClient({
      tables: { child_profiles: [child], consent_records: consent },
      rpcs: {
        child_guardians: () => ({ data: ownerView }),
        record_consent: (args) => {
          consent.push({ child_id: childId, policy_version: args.p_consent_version as string });
          return { data: null };
        },
      },
    });
    render(`/account/child/${childId}`, client);
    expect(await screen.findByRole('heading', { name: 'The privacy notice has changed' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Read the privacy notice' })).toHaveAttribute('href', '/privacy');
    expect((await axe.run(document.body)).violations).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'I have read it and agree' }));
    expect(rpc).toHaveBeenCalledWith('record_consent', { p_child: childId, p_consent_version: PRIVACY_NOTICE_VERSION });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'The privacy notice has changed' })).not.toBeInTheDocument());
  });

  it('says nothing when the current version is already agreed', async () => {
    const { client } = fakeClient({
      tables: { child_profiles: [child], consent_records: [{ child_id: childId, policy_version: PRIVACY_NOTICE_VERSION }] },
      rpcs: { child_guardians: () => ({ data: ownerView }) },
    });
    render(`/account/child/${childId}`, client);
    expect(await screen.findByRole('heading', { name: 'Meera' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'The privacy notice has changed' })).not.toBeInTheDocument();
  });
});

describe("a child's page, for the main parent", () => {
  const setup = (rpcs: Record<string, (args: Row) => RpcResult> = {}) =>
    fakeClient({
      tables: {
        child_profiles: [child],
        caregiver_invitations: [{ id: 'inv-1', child_id: childId, status: 'pending', invitee_email: 'grandma@example.test', expires_at: inAWeek }],
      },
      rpcs: { child_guardians: () => ({ data: ownerView }), create_invitation: () => ({ data: 'a'.repeat(64) }), ...rpcs },
    });

  it('lists the adults who help, with emails', async () => {
    const { client } = setup();
    render(`/account/child/${childId}`, client);
    expect(await screen.findByRole('heading', { name: 'Meera' })).toBeInTheDocument();
    expect(screen.getByText('helper@example.test')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
  });

  it('creates an invitation link to share, carrying the token after the #', async () => {
    const user = userEvent.setup();
    const { client, rpc } = setup();
    render(`/account/child/${childId}`, client);
    await user.type(await screen.findByLabelText("Caregiver's email"), ' grandpa@example.test ');
    await user.click(screen.getByRole('button', { name: 'Create invitation link' }));
    expect(rpc).toHaveBeenCalledWith('create_invitation', { p_child: childId, p_email: 'grandpa@example.test' });
    const link = (await screen.findByLabelText('Invitation link')) as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}${import.meta.env.BASE_URL}#/invite/${'a'.repeat(64)}`);
    expect(screen.getByRole('status')).toHaveTextContent('works once, for 7 days');
  });

  it("explains when an email can't be invited", async () => {
    const user = userEvent.setup();
    const { client } = setup({ create_invitation: () => ({ error: { code: 'P0004', message: '' } }) });
    render(`/account/child/${childId}`, client);
    await user.type(await screen.findByLabelText("Caregiver's email"), 'helper@example.test');
    await user.click(screen.getByRole('button', { name: 'Create invitation link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already helps');
  });

  it('cancels a waiting invitation and removes a caregiver', async () => {
    const user = userEvent.setup();
    const { client, rpc } = setup();
    render(`/account/child/${childId}`, client);
    await user.click(await screen.findByRole('button', { name: 'Cancel the invitation for grandma@example.test' }));
    expect(rpc).toHaveBeenCalledWith('revoke_invitation', { p_invitation: 'inv-1' });
    await user.click(screen.getByRole('button', { name: 'Remove helper@example.test' }));
    expect(rpc).toHaveBeenCalledWith('remove_guardian', { p_child: childId, p_parent: 'helper' });
  });

  it('removes the child only after the password is entered again', async () => {
    const user = userEvent.setup();
    const { client, rpc, auth } = setup();
    render(`/account/child/${childId}`, client);
    await user.click(await screen.findByRole('button', { name: 'I understand, continue' }));
    await user.type(screen.getByLabelText('Enter your password to confirm'), 'letters1234');
    await user.click(screen.getByRole('button', { name: 'Permanently remove Meera' }));
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'parent@example.test', password: 'letters1234' });
    expect(rpc).toHaveBeenCalledWith('delete_child', { p_child: childId });
    expect(await screen.findByRole('heading', { name: 'Your account' })).toBeInTheDocument();
  });

  it('does not remove the child when the password is wrong', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({
      passwordOk: false,
      tables: { child_profiles: [child] },
      rpcs: { child_guardians: () => ({ data: ownerView }) },
    });
    render(`/account/child/${childId}`, client);
    await user.click(await screen.findByRole('button', { name: 'I understand, continue' }));
    await user.type(screen.getByLabelText('Enter your password to confirm'), 'wrongpass12');
    await user.click(screen.getByRole('button', { name: 'Permanently remove Meera' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That password didn't work");
    expect(rpc).not.toHaveBeenCalledWith('delete_child', expect.anything());
  });
});

describe("a child's page, for a caregiver", () => {
  it('shows no invite or remove controls, hides the owner email, and offers to stop helping', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ tables: { child_profiles: [child] }, rpcs: { child_guardians: () => ({ data: caregiverView }) } });
    render(`/account/child/${childId}`, client);
    expect(await screen.findByText('Another adult')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Invite a caregiver' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I understand, continue' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stop helping' }));
    expect(rpc).toHaveBeenCalledWith('remove_guardian', { p_child: childId, p_parent: 'me' });
  });

  it('shows "not found" for a child the adult cannot see', async () => {
    const { client } = fakeClient();
    render('/account/child/someone-else', client);
    expect(await screen.findByRole('heading', { name: 'Child not found' })).toBeInTheDocument();
  });
});

describe('accessibility of the signed-in screens', () => {
  const check = async (container: HTMLElement) => {
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.passes.length, 'axe ran no checks').toBeGreaterThan(10);
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  };

  it("the owner's child page, with an invitation link showing and removal open", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({
      tables: {
        child_profiles: [child],
        caregiver_invitations: [{ id: 'inv-1', child_id: childId, status: 'pending', invitee_email: 'grandma@example.test', expires_at: inAWeek }],
      },
      rpcs: { child_guardians: () => ({ data: ownerView }), create_invitation: () => ({ data: 'a'.repeat(64) }) },
    });
    const { container } = render(`/account/child/${childId}`, client);
    await user.type(await screen.findByLabelText("Caregiver's email"), 'grandpa@example.test');
    await user.click(screen.getByRole('button', { name: 'Create invitation link' }));
    await screen.findByLabelText('Invitation link');
    await user.click(screen.getByRole('button', { name: 'I understand, continue' }));
    await check(container);
  });

  it('the account page and the invitation page', async () => {
    const account = render('/account', fakeClient({ tables: { child_profiles: [child] } }).client);
    await screen.findByRole('link', { name: 'Meera · 7-8 years' });
    await check(account.container);
    account.unmount();
    const invite = render('/invite/x', fakeClient().client);
    await screen.findByRole('button', { name: 'Accept invitation' });
    await check(invite.container);
  });
});

describe('accepting an invitation', () => {
  const token = 'b'.repeat(64);

  it('asks a signed-out visitor to sign in, then comes back to the invitation', async () => {
    const user = userEvent.setup();
    const signedOut = fakeClient({ signedIn: false });
    render(`/invite/${token}`, signedOut.client);
    await user.click(await screen.findByRole('link', { name: 'Sign in' }));
    await user.type(screen.getByLabelText('Email'), 'helper@example.test');
    await user.type(screen.getByLabelText('Password'), 'letters1234');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    // Back on the invitation, not the account page. (The fake never reports the new session, so the
    // invitation page still shows its signed-out view; the accept flow is tested below.)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Caregiver invitation' })).toBeInTheDocument());
    expect(signedOut.auth.signInWithPassword).toHaveBeenCalled();
  });

  it('needs agreement, then accepts and opens the child page', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({
      email: 'helper@example.test',
      tables: { child_profiles: [child] },
      rpcs: { accept_invitation: () => ({ data: childId }), child_guardians: () => ({ data: caregiverView }) },
    });
    render(`/invite/${token}`, client);
    expect(await screen.findByText(/signed in as helper@example.test/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
    expect(screen.getByRole('alert')).toHaveTextContent('tick the box');
    expect(rpc).not.toHaveBeenCalled();

    await user.click(screen.getByRole('checkbox', { name: /only to support this child/ }));
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
    expect(rpc).toHaveBeenCalledWith('accept_invitation', { p_token: token, p_consent_version: PRIVACY_NOTICE_VERSION });
    expect(await screen.findByRole('heading', { name: 'Meera' })).toBeInTheDocument();
  });

  it('gives one explanation for any unusable invitation', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({ rpcs: { accept_invitation: () => ({ error: { code: 'P0002', message: '' } }) } });
    render(`/invite/${token}`, client);
    await user.click(await screen.findByRole('checkbox', { name: /only to support this child/ }));
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('different email');
  });
});
