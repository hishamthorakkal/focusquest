import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';

type Row = Record<string, unknown>;
type Session = { user: { id: string; email?: string; is_anonymous: boolean } } | null;

// A stand-in for Supabase with a real session lifecycle: sign-out and anonymous sign-in change the
// session and notify listeners, as supabase-js does. What tables return depends on who is signed in.
function fakeClient({
  start = 'parent' as 'parent' | 'signed-out' | 'device',
  deviceLinked = true,
  childError = false,
  linkResult = 'child-1' as string | null,
  devices = [] as Row[],
  guardians = [{ parent_id: 'me', role: 'owner', email: 'parent@example.test', is_me: true }] as Row[],
} = {}) {
  const parent: Session = { user: { id: 'me', email: 'parent@example.test', is_anonymous: false } };
  const device: Session = { user: { id: 'dev', is_anonymous: true } };
  let session: Session = start === 'parent' ? parent : start === 'device' ? device : null;
  let linked = deviceLinked;
  const listeners: ((event: string, s: Session) => void)[] = [];
  const setSession = (event: string, next: Session) => {
    session = next;
    listeners.forEach((l) => l(event, next));
  };

  const child = { id: 'child-1', nickname: 'Asha', age_band: '7-8', theme: 'wild' };
  const tableRows = (table: string): Row[] => {
    if (table === 'child_profiles') {
      if (session?.user.is_anonymous) return linked ? [child] : [];
      return session ? [child] : [];
    }
    if (table === 'child_device_sessions') return session && !session.user.is_anonymous ? devices : [];
    return [];
  };

  const from = vi.fn((table: string) => {
    const filters: [string, unknown][] = [];
    const rows = () => tableRows(table).filter((r) => filters.every(([k, v]) => r[k] === v));
    const failing = table === 'child_profiles' && childError && session?.user.is_anonymous;
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => (filters.push([column, value]), query),
      gte: () => query,
      order: () => query,
      maybeSingle: async () => (failing ? { data: null, error: { message: 'offline' } } : { data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => void) => resolve({ data: rows(), error: null }),
    };
    return query;
  });

  const rpc = vi.fn(async (name: string, args: Row) => {
    if (name === 'child_guardians') return { data: guardians, error: null };
    if (name === 'create_device_link') return { data: 'ABCDEFGH', error: null };
    if (name === 'link_child_device') {
      if (linkResult) linked = true;
      return { data: linkResult, error: null };
    }
    void args;
    return { data: null, error: null };
  });

  const auth = {
    getSession: vi.fn(async () => ({ data: { session } })),
    onAuthStateChange: vi.fn((listener: (event: string, s: Session) => void) => {
      listeners.push(listener);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }),
    signOut: vi.fn(async () => (setSession('SIGNED_OUT', null), { error: null })),
    signInAnonymously: vi.fn(async () => (setSession('SIGNED_IN', device), { data: { session: device }, error: null })),
    signInWithPassword: vi.fn(async () => ({ error: null })),
  };
  return { client: { auth, rpc, from } as unknown as SupabaseClient, auth, rpc };
}

const render = (path: string, client: SupabaseClient) => renderAt(path, initialRewardsState, client);
const later = new Date(Date.now() + 30 * 86_400_000).toISOString();
const device = (id: string, linkedBy: string, label: string | null) => ({
  id,
  child_id: 'child-1',
  linked_by: linkedBy,
  label,
  linked_at: new Date().toISOString(),
  expires_at: later,
  revoked_at: null,
});

describe("a child's devices, on the child's page", () => {
  it('lists linked devices and lets the owner unlink any of them', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ devices: [device('d1', 'someone', 'Kitchen tablet'), { ...device('d2', 'me', 'Old phone'), revoked_at: later }] });
    render('/account/child/child-1', client);
    expect(await screen.findByText('Kitchen tablet')).toBeInTheDocument();
    expect(screen.queryByText('Old phone')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unlink Kitchen tablet' }));
    expect(rpc).toHaveBeenCalledWith('revoke_child_device', { p_session: 'd1' });
  });

  it('lets a caregiver unlink only the devices they linked', async () => {
    const { client } = fakeClient({
      guardians: [
        { parent_id: 'owner', role: 'owner', email: null, is_me: false },
        { parent_id: 'me', role: 'caregiver', email: 'parent@example.test', is_me: true },
      ],
      devices: [device('d1', 'owner', 'Kitchen tablet'), device('d2', 'me', "Grandma's phone")],
    });
    render('/account/child/child-1', client);
    expect(await screen.findByRole('button', { name: "Unlink Grandma's phone" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unlink Kitchen tablet' })).not.toBeInTheDocument();
  });

  it('creates a code, then can hand this device over to child mode with the code filled in', async () => {
    const user = userEvent.setup();
    const { client, rpc, auth } = fakeClient();
    render('/account/child/child-1', client);
    await user.type(await screen.findByLabelText('Device name (optional)'), 'Kitchen tablet');
    await user.click(screen.getByRole('button', { name: 'Get a link code' }));
    expect(rpc).toHaveBeenCalledWith('create_device_link', { p_child: 'child-1', p_label: 'Kitchen tablet' });
    expect(await screen.findByText('ABCD-EFGH')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Use this device for child mode instead' }));
    expect(auth.signOut).toHaveBeenCalled();
    expect(await screen.findByLabelText('Link code')).toHaveValue('ABCD-EFGH');
  });
});

describe("setting up a child's device", () => {
  it('signs in anonymously, redeems the code and opens child mode for that child', async () => {
    const user = userEvent.setup();
    const { client, rpc, auth } = fakeClient({ start: 'signed-out', deviceLinked: false });
    render('/link-device', client);
    await user.type(await screen.findByLabelText('Link code'), 'abcd-efgh');
    await user.click(screen.getByRole('button', { name: 'Link this device' }));
    expect(auth.signInAnonymously).toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('link_child_device', { p_code: 'abcd-efgh' });
    expect(await screen.findByRole('heading', { name: 'Hi, Asha!' })).toBeInTheDocument();
  });

  it('explains a code that did not work', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({ start: 'signed-out', deviceLinked: false, linkResult: null });
    render('/link-device', client);
    await user.type(await screen.findByLabelText('Link code'), 'WRONGONE');
    await user.click(screen.getByRole('button', { name: 'Link this device' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That code didn't work");
  });

  it('signs a parent out before a device can be set up', async () => {
    const user = userEvent.setup();
    const { client, auth } = fakeClient();
    render('/link-device', client);
    expect(await screen.findByText(/you'll be signed out first/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out and continue' }));
    expect(auth.signOut).toHaveBeenCalled();
    expect(await screen.findByLabelText('Link code')).toBeInTheDocument();
  });
});

describe('child mode on a device', () => {
  it('greets the linked child', async () => {
    const { client } = fakeClient({ start: 'device' });
    render('/child', client);
    expect(await screen.findByRole('heading', { name: 'Hi, Asha!' })).toBeInTheDocument();
  });

  it('says the device is no longer linked when the server shows no child', async () => {
    const { client } = fakeClient({ start: 'device', deviceLinked: false });
    render('/child/adventure', client);
    expect(await screen.findByRole('heading', { name: "This device isn't linked" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Done/ })).not.toBeInTheDocument();
  });

  it('carries on without a name when the server cannot be reached', async () => {
    const { client } = fakeClient({ start: 'device', childError: true });
    render('/child', client);
    expect(await screen.findByRole('heading', { name: 'Hi there!' })).toBeInTheDocument();
  });

  it('is not an adult: the account page sends it to sign in, with a warning', async () => {
    const { client } = fakeClient({ start: 'device' });
    render('/account', client);
    expect(await screen.findByRole('heading', { name: 'Parent sign in' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Signing in as a parent ends child mode');
  });

  it('offers child mode, not device setup, on the start page', async () => {
    const { client } = fakeClient({ start: 'device' });
    render('/', client);
    expect(await screen.findByRole('link', { name: 'Start child mode' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('link', { name: "Set up a child's device" })).not.toBeInTheDocument());
  });
});

describe('accessibility of the device screens', () => {
  const check = async (container: HTMLElement) => {
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.passes.length, 'axe ran no checks').toBeGreaterThan(10);
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  };

  it('the devices section with a code showing', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({ devices: [device('d1', 'me', 'Kitchen tablet')] });
    const { container } = render('/account/child/child-1', client);
    await user.click(await screen.findByRole('button', { name: 'Get a link code' }));
    await screen.findByText('ABCD-EFGH');
    await check(container);
  });

  it('the setup page and the unlinked page', async () => {
    const setup = render('/link-device', fakeClient({ start: 'signed-out' }).client);
    await screen.findByLabelText('Link code');
    await check(setup.container);
    setup.unmount();
    const unlinked = render('/child', fakeClient({ start: 'device', deviceLinked: false }).client);
    await screen.findByRole('heading', { name: "This device isn't linked" });
    await check(unlinked.container);
  });
});
