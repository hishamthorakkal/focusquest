import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';
import { passwordIsAcceptable } from '../../src/features/auth/AuthScreens';
import { PRIVACY_NOTICE_VERSION } from '../../src/features/auth/policy';
type Children = { id: string; nickname: string; age_band: string; theme: string }[];

function fakeClient({ signedIn = false, children = [] as Children } = {}) {
  const session = signedIn ? { user: { id: 'u1', email: 'parent@example.test' } } : null;
  const list = [...children];
  const auth = {
    getSession: vi.fn(async () => ({ data: { session } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signInWithPassword: vi.fn(async () => ({ error: { message: 'Invalid login credentials', status: 400 } })),
    signUp: vi.fn(async () => ({ data: {}, error: null })),
    resetPasswordForEmail: vi.fn(async () => ({ error: null })),
    signOut: vi.fn(async () => ({ error: null })),
  };
  const rpc = vi.fn(async (_name: string, args: { p_nickname: string; p_age_band: string }) => {
    list.push({ id: `c${list.length}`, nickname: args.p_nickname, age_band: args.p_age_band, theme: 'wild' });
    return { data: 'new-id', error: null };
  });
  // Chainable like supabase-js; every query answers with the child list (enough for these screens).
  const from = vi.fn(() => {
    const query = {
      select: () => query,
      eq: () => query,
      gte: () => query,
      order: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (value: unknown) => void) => resolve({ data: [...list], error: null }),
    };
    return query;
  });
  return { client: { auth, rpc, from } as unknown as SupabaseClient, auth, rpc };
}

const render = (path: string, client: SupabaseClient | null) => renderAt(path, initialRewardsState, client);

describe('without a backend (the public demo)', () => {
  it.each(['/signin', '/signup', '/forgot', '/account'])('%s explains accounts are not available yet', (path) => {
    render(path, null);
    expect(screen.getByRole('heading', { name: 'Parent accounts are coming soon' })).toBeInTheDocument();
  });

  it('does not offer parent sign in on the start page', () => {
    render('/', null);
    expect(screen.queryByRole('link', { name: 'Parent sign in' })).not.toBeInTheDocument();
    expect(screen.getByText(/Nothing you do here is sent to any server/)).toBeInTheDocument();
  });
});

describe('with a backend', () => {
  it('the start page says what is saved to the server, and never that nothing is', async () => {
    render('/', fakeClient().client);
    expect(await screen.findByRole('link', { name: 'Parent sign in' })).toBeInTheDocument();
    expect(screen.getByText(/Parent accounts and linked child devices save to the FocusQuest server/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing you do here is sent/)).not.toBeInTheDocument();
  });
});

describe('password rule', () => {
  it('matches the server: at least 10 characters with letters and digits', () => {
    expect(passwordIsAcceptable('short1')).toBe(false);
    expect(passwordIsAcceptable('onlyletterslong')).toBe(false);
    expect(passwordIsAcceptable('1234567890')).toBe(false);
    expect(passwordIsAcceptable('letters1234')).toBe(true);
  });
});

describe('sign up', () => {
  it('checks the password before contacting the server', async () => {
    const user = userEvent.setup();
    const { client, auth } = fakeClient();
    render('/signup', client);
    await user.type(screen.getByLabelText('Email'), 'parent@example.test');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByRole('alert')).toHaveTextContent('at least 10 characters');
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it('asks Supabase to send the confirmation link back to this app, then says to check email', async () => {
    const user = userEvent.setup();
    const { client, auth } = fakeClient();
    render('/signup', client);
    await user.type(screen.getByLabelText('Email'), ' parent@example.test ');
    await user.type(screen.getByLabelText('Password'), 'letters1234');
    await user.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'parent@example.test',
      password: 'letters1234',
      options: { emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL}` },
    });
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
  });
});

describe('sign in and password reset', () => {
  it('shows one general message on failure, revealing nothing about the account', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient();
    render('/signin', client);
    await user.type(screen.getByLabelText('Email'), 'someone@example.test');
    await user.type(screen.getByLabelText('Password'), 'wrongpass12');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That didn't work");
  });

  it('gives the same answer for any email when a reset link is requested', async () => {
    const user = userEvent.setup();
    const { client, auth } = fakeClient();
    render('/forgot', client);
    await user.type(screen.getByLabelText('Email'), 'nobody@example.test');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('nobody@example.test', {
      redirectTo: `${window.location.origin}${import.meta.env.BASE_URL}`,
    });
    expect(await screen.findByRole('status')).toHaveTextContent('If an account uses this email');
  });

  it('does not show the new-password screen without a reset link', async () => {
    const { client } = fakeClient({ signedIn: true });
    render('/reset', client);
    expect(await screen.findByRole('heading', { name: 'Reset your password' })).toBeInTheDocument();
  });
});

describe('account', () => {
  it('sends signed-out visitors to sign in', async () => {
    const { client } = fakeClient();
    render('/account', client);
    expect(await screen.findByRole('heading', { name: 'Parent sign in' })).toBeInTheDocument();
  });

  it('lists children and adds one through create_child', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ signedIn: true, children: [{ id: 'c0', nickname: 'Asha', age_band: '7-8', theme: 'wild' }] });
    render('/account', client);
    expect(await screen.findByText('Asha · 7-8 years')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Nickname/), '  Ravi ');
    await user.click(screen.getByLabelText('9-10 years'));
    await user.click(screen.getByRole('checkbox', { name: /legal guardian/ }));
    await user.click(screen.getByRole('button', { name: 'Add child' }));
    expect(rpc).toHaveBeenCalledWith('create_child', {
      p_nickname: 'Ravi',
      p_age_band: '9-10',
      p_theme: 'wild',
      p_consent_version: PRIVACY_NOTICE_VERSION,
    });
    // Adding a child goes straight to onboarding; tests/ui/onboarding.test.tsx covers that flow.
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  });

  it('rejects an empty nickname without contacting the server', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ signedIn: true });
    render('/account', client);
    await user.click(await screen.findByRole('button', { name: 'Add child' }));
    expect(screen.getByRole('alert')).toHaveTextContent('1 to 30 characters');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('signs out', async () => {
    const user = userEvent.setup();
    const { client, auth } = fakeClient({ signedIn: true });
    render('/account', client);
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(auth.signOut).toHaveBeenCalled());
  });
});
