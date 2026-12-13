import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';

type Row = Record<string, unknown>;

// A supabase-js stand-in: reads answer from per-table rows (eq filters applied), writes are recorded.
function fakeClient({
  who = 'owner' as 'owner' | 'caregiver' | 'device',
  tables = {} as Record<string, Row[]>,
  rpcError = null as { code: string; message: string } | null,
} = {}) {
  const session =
    who === 'device'
      ? { user: { id: 'dev', is_anonymous: true } }
      : { user: { id: 'me', email: 'parent@example.test', is_anonymous: false } };
  const guardians =
    who === 'owner'
      ? [{ parent_id: 'me', role: 'owner', email: 'parent@example.test', is_me: true }]
      : [
          { parent_id: 'owner', role: 'owner', email: null, is_me: false },
          { parent_id: 'me', role: 'caregiver', email: 'parent@example.test', is_me: true },
        ];
  const updates: { table: string; values: Row; filters: [string, unknown][] }[] = [];

  const from = vi.fn((table: string) => {
    const filters: [string, unknown][] = [];
    let write: Row | null = null;
    const rows = () => (tables[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
    const query = {
      select: () => query,
      update: (values: Row) => ((write = values), query),
      eq: (column: string, value: unknown) => (filters.push([column, value]), query),
      gte: () => query,
      order: () => query,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => void) => {
        if (write) {
          updates.push({ table, values: write, filters });
          return resolve({ data: null, error: null });
        }
        return resolve({ data: rows(), error: null });
      },
    };
    return query;
  });
  const rpc = vi.fn(async (name: string) => {
    if (rpcError) return { data: null, error: rpcError };
    if (name === 'child_guardians') return { data: guardians, error: null };
    return { data: null, error: null };
  });
  const auth = {
    getSession: vi.fn(async () => ({ data: { session } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: vi.fn(async () => ({ error: null })),
  };
  return { client: { auth, rpc, from } as unknown as SupabaseClient, rpc, updates };
}

const meera = { id: 'child-1', nickname: 'Meera', age_band: '7-8', theme: 'wild' };
const render = (path: string, client: SupabaseClient) => renderAt(path, initialRewardsState, client);

describe('onboarding a new child', () => {
  it('chooses a world together, saves optional details, then points to next steps', async () => {
    const user = userEvent.setup();
    const { client, rpc, updates } = fakeClient({ tables: { child_profiles: [meera] } });
    render('/account/child/child-1/setup', client);

    expect(await screen.findByRole('heading', { name: "Choose Meera's world together" })).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Robo Builders, with Bolt' }));
    expect(updates).toEqual([{ table: 'child_profiles', values: { theme: 'robo' }, filters: [['id', 'child-1']] }]);

    expect(await screen.findByRole('heading', { name: 'About Meera' })).toBeInTheDocument();
    expect(screen.getByText(/no test and no diagnosis/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Robots' }));
    await user.click(screen.getByRole('checkbox', { name: 'Getting ready in the morning' }));
    await user.click(screen.getByRole('checkbox', { name: 'Timers' }));
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(rpc).toHaveBeenCalledWith('save_support_profile', {
      p_child: 'child-1',
      p_interests: ['robots'],
      p_strengths: [],
      p_difficulties: ['mornings'],
      p_supports: ['timers'],
    });

    expect(await screen.findByRole('heading', { name: 'Meera is ready' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Go to Meera's page" })).toHaveAttribute('href', '/account/child/child-1');
  });

  it('lets the parent skip the details', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ tables: { child_profiles: [meera] } });
    render('/account/child/child-1/setup', client);
    await user.click(await screen.findByRole('button', { name: 'Wild Explorers, with Moss' }));
    await user.click(await screen.findByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByRole('heading', { name: 'Meera is ready' })).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalledWith('save_support_profile', expect.anything());
  });

  it('shows earlier answers when the parent comes back to edit', async () => {
    const { client } = fakeClient({
      tables: {
        child_profiles: [meera],
        child_support_profiles: [{ child_id: 'child-1', interests: ['space'], strengths: [], difficulties: [], supports: [] }],
      },
    });
    const user = userEvent.setup();
    render('/account/child/child-1/setup', client);
    await user.click(await screen.findByRole('button', { name: 'Wild Explorers, with Moss' }));
    expect(await screen.findByRole('checkbox', { name: 'Space' })).toBeChecked();
  });

  it('is for the owner only: a caregiver is sent to the child page', async () => {
    const { client } = fakeClient({ who: 'caregiver', tables: { child_profiles: [meera] } });
    render('/account/child/child-1/setup', client);
    expect(await screen.findByRole('heading', { name: 'Meera' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change world or details' })).not.toBeInTheDocument();
  });
});

describe("the child's page", () => {
  it('shows what was shared and recent check-ins, without scores', async () => {
    const { client } = fakeClient({
      tables: {
        child_profiles: [meera],
        child_support_profiles: [{ child_id: 'child-1', interests: ['robots'], strengths: ['kind'], difficulties: ['bedtime'], supports: [] }],
        feeling_checkins: [
          { id: 'f1', child_id: 'child-1', feeling_code: 'worried', help_choice: 'adult', server_time: new Date().toISOString() },
          { id: 'f2', child_id: 'child-1', feeling_code: 'happy', help_choice: 'nothing', server_time: new Date().toISOString() },
        ],
      },
    });
    render('/account/child/child-1', client);
    expect(await screen.findByText('Bedtime')).toBeInTheDocument();
    expect(screen.getByText('Kind')).toBeInTheDocument();
    expect(screen.getByText(/Talk to a grown-up/)).toBeInTheDocument();
    expect(screen.getAllByText(/Happy|Worried/)).toHaveLength(2);
    expect(screen.getByText(/not for scoring/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change world or details' })).toHaveAttribute('href', '/account/child/child-1/setup');
  });

  it('says when nothing has been shared or checked in', async () => {
    const { client } = fakeClient({ tables: { child_profiles: [meera] } });
    render('/account/child/child-1', client);
    expect(await screen.findByText('Nothing shared yet.')).toBeInTheDocument();
    expect(screen.getByText('No check-ins in the last 14 days.')).toBeInTheDocument();
  });
});

describe('feelings check-in on a linked device', () => {
  it('sends the coded feeling and help choice with a fresh id', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ who: 'device', tables: { child_profiles: [meera] } });
    render('/child/feelings', client);
    await user.click(await screen.findByRole('button', { name: /Worried/ }));
    await user.click(screen.getByRole('button', { name: 'Talk to a grown-up' }));
    expect(rpc).toHaveBeenCalledWith('record_feeling', {
      p_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      p_feeling: 'worried',
      p_help: 'adult',
      p_client_time: expect.any(String),
    });
    expect(screen.getByRole('heading', { name: 'Thanks for telling me. All feelings are okay.' })).toBeInTheDocument();
  });

  it('never shows the child an upload problem', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({ who: 'device', tables: { child_profiles: [meera] }, rpcError: { code: 'P0001', message: 'Too many' } });
    render('/child/feelings', client);
    await user.click(await screen.findByRole('button', { name: /Calm/ }));
    await user.click(screen.getByRole('button', { name: 'Nothing right now' }));
    expect(await screen.findByRole('heading', { name: 'Thanks for telling me. All feelings are okay.' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is not sent from the demo or a parent session', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ tables: { child_profiles: [meera] } });
    render('/child/feelings', client);
    await user.click(await screen.findByRole('button', { name: /Calm/ }));
    await user.click(screen.getByRole('button', { name: 'A quiet space' }));
    expect(rpc).not.toHaveBeenCalledWith('record_feeling', expect.anything());
  });
});

describe('themes and settings', () => {
  it("a linked device shows the world from the child's profile", async () => {
    const { client } = fakeClient({ who: 'device', tables: { child_profiles: [{ ...meera, theme: 'robo' }] } });
    render('/child', client);
    expect(await screen.findByRole('heading', { name: 'Hi, Meera!' })).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('robo'));
  });

  it("on a child's device, settings explain the world instead of offering it", async () => {
    const { client } = fakeClient({ who: 'device', tables: { child_profiles: [meera] } });
    render('/settings', client);
    expect(await screen.findByText(/world chosen in the child's profile/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Robo Builders/ })).not.toBeInTheDocument();
  });

  it('larger text scales the whole interface', async () => {
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(screen.getByRole('checkbox', { name: 'Larger text' }));
    expect(document.documentElement.classList.contains('large-text')).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: 'Larger text' }));
    expect(document.documentElement.classList.contains('large-text')).toBe(false);
  });
});

describe('accessibility of the onboarding screens', () => {
  const check = async (container: HTMLElement) => {
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.passes.length, 'axe ran no checks').toBeGreaterThan(10);
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  };

  it('each setup step and the child summary', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({ tables: { child_profiles: [meera] } });
    const { container, unmount } = render('/account/child/child-1/setup', client);
    await screen.findByRole('heading', { name: "Choose Meera's world together" });
    await check(container);
    await user.click(screen.getByRole('button', { name: 'Wild Explorers, with Moss' }));
    await screen.findByRole('heading', { name: 'About Meera' });
    await check(container);
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await screen.findByRole('heading', { name: 'Meera is ready' });
    await check(container);
    unmount();
    const page = render('/account/child/child-1', fakeClient({ tables: { child_profiles: [meera] } }).client);
    await screen.findByText('Nothing shared yet.');
    await check(page.container);
  });
});
