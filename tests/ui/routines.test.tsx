import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';
import { placeholderMission, placeholderScreenEnd } from '../../src/content/placeholder';
import { starterRoutines } from '../../src/features/routines/codes';

type Row = Record<string, unknown>;
type RpcResult = { data: unknown; error: { code: string; message: string } | null };

// A supabase-js stand-in: table reads answer from rows (eq filters applied); RPCs answer from handlers.
function fakeClient({
  who = 'owner' as 'owner' | 'device',
  tables = {} as Record<string, Row[]>,
  rpcs = {} as Record<string, (args: Record<string, unknown>) => unknown>,
} = {}) {
  const session =
    who === 'device'
      ? { user: { id: 'dev', is_anonymous: true } }
      : { user: { id: 'me', email: 'parent@example.test', is_anonymous: false } };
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
  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}): Promise<RpcResult> => {
    if (name === 'child_guardians') return { data: [{ parent_id: 'me', role: 'owner', email: 'parent@example.test', is_me: true }], error: null };
    const handler = rpcs[name];
    if (!handler) return { data: null, error: null };
    const out = handler(args);
    return out && typeof out === 'object' && 'error' in (out as object) ? (out as RpcResult) : { data: out, error: null };
  });
  const auth = {
    getSession: vi.fn(async () => ({ data: { session } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: vi.fn(async () => ({ error: null })),
  };
  return { client: { auth, rpc, from } as unknown as SupabaseClient, rpc, tables };
}

const asha = { id: 'child-1', nickname: 'Asha', age_band: '7-8', theme: 'wild' };
const render = (path: string, client: SupabaseClient) => renderAt(path, initialRewardsState, client);
const planItem = (assignment: string, body = placeholderMission.body, completed = false) => ({
  assignment,
  version: `v-${assignment}`,
  interventionId: 'X',
  kind: 'mission',
  content: body,
  completed,
});

describe("today's adventure on a linked device", () => {
  it('runs the planned activity from its approved content and records it', async () => {
    const user = userEvent.setup();
    const ledger: Row[] = [];
    const { client, rpc } = fakeClient({
      who: 'device',
      tables: { child_profiles: [asha], coin_ledger: ledger },
      rpcs: {
        todays_plan: () => [planItem('a1'), planItem('a2', placeholderScreenEnd.body)],
        record_activity: (args) => {
          if (args.p_type !== 'completed') return { duplicate: false, completed: false, coins: 0 };
          ledger.push({ amount: 10 });
          return { duplicate: false, completed: true, coins: 10 };
        },
      },
    });
    render('/child/adventure', client);
    expect(await screen.findByRole('heading', { name: "Today's adventure" })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Switching off kindly' }));
    expect(rpc).toHaveBeenCalledWith('record_activity', expect.objectContaining({ p_assignment: 'a2', p_type: 'started' }));
    expect(screen.getByRole('heading', { name: placeholderScreenEnd.body.steps[0]!.en })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Take a break' }));
    expect(rpc).toHaveBeenCalledWith('record_activity', expect.objectContaining({ p_type: 'paused' }));
    await user.click(screen.getByRole('button', { name: "I'm ready" }));
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(rpc).toHaveBeenCalledWith('record_activity', {
      p_event: expect.stringMatching(/^[0-9a-f-]{36}$/),
      p_assignment: 'a2',
      p_type: 'completed',
      p_client_time: expect.any(String),
    });
    expect(await screen.findByText(/10 coins/)).toBeInTheDocument();
    // The nav shows the server's balance once it is refreshed.
    expect(await screen.findByRole('link', { name: /10 coins/ })).toBeInTheDocument();
  });

  it('says so when the coins were already earned on another device', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({
      who: 'device',
      tables: { child_profiles: [asha] },
      rpcs: { todays_plan: () => [planItem('a1')], record_activity: () => ({ duplicate: true, completed: true, coins: 10 }) },
    });
    render('/child/adventure', client);
    await user.click(await screen.findByRole('button', { name: 'Start your homework' }));
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText("Today's coins for this are already in your treasure.")).toBeInTheDocument();
    expect(screen.queryByText(/coins!/)).not.toBeInTheDocument();
  });

  it('shows the activity in Malayalam when the app is in Malayalam', async () => {
    // The device's saved language setting, as a child or adult would have chosen it in Settings.
    localStorage.setItem('fq.settings.v1', JSON.stringify({ language: 'ml' }));
    const { client } = fakeClient({ who: 'device', tables: { child_profiles: [asha] }, rpcs: { todays_plan: () => [planItem('a1')] } });
    render('/child/adventure', client);
    expect(await screen.findByRole('button', { name: 'ഗൃഹപാഠം തുടങ്ങാം' })).toBeInTheDocument();
  });

  it('handles an empty plan and an unreachable server gently', async () => {
    const empty = fakeClient({ who: 'device', tables: { child_profiles: [asha] }, rpcs: { todays_plan: () => [] } });
    const { unmount } = render('/child/adventure', empty.client);
    expect(await screen.findByText("Nothing is planned for today. That's okay!")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ideas away from the screen' })).toBeInTheDocument();
    unmount();
    const down = fakeClient({ who: 'device', tables: { child_profiles: [asha] }, rpcs: { todays_plan: () => ({ data: null, error: { code: 'x', message: 'offline' } }) } });
    render('/child/adventure', down.client);
    expect(await screen.findByText("Today's adventure can't be loaded right now.")).toBeInTheDocument();
  });
});

describe('routines on a linked device', () => {
  it("ticks the family's routine on the server and tells the child once when coins are earned", async () => {
    const user = userEvent.setup();
    const done: string[] = [];
    let earnedAlready = false;
    const steps = ['deviceAway', 'chooseOffline'];
    const { client, rpc } = fakeClient({
      who: 'device',
      tables: { child_profiles: [asha] },
      rpcs: {
        todays_routines: () => [{ id: 'r1', name: 'screenEnd', steps, version: 1, done: [] }],
        record_routine_step: (args) => {
          const step = args.p_step as string;
          if (args.p_done) done.push(step);
          else done.splice(done.indexOf(step), 1);
          const completed = steps.every((s) => done.includes(s));
          // Coins are earned the first time the routine is complete today, never again.
          const earnedNow = completed && !earnedAlready;
          if (completed) earnedAlready = true;
          return { done: steps.filter((s) => done.includes(s)), completed, coins: earnedAlready ? 3 : 0, earnedNow };
        },
      },
    });
    render('/child/routines', client);
    expect(await screen.findByRole('heading', { name: 'Screen time ending' })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Put the device in its place/ }));
    expect(rpc).toHaveBeenCalledWith('record_routine_step', expect.objectContaining({ p_routine: 'r1', p_step: 'deviceAway', p_done: true }));
    await user.click(screen.getByRole('checkbox', { name: /Choose something to do away from screens/ }));
    expect(await screen.findByText(/3 coins/)).toBeInTheDocument();
    expect(screen.getByText('All done! Nice work getting ready.')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Put the device in its place/ }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Put the device in its place/ })).not.toBeChecked());
    expect(rpc).toHaveBeenCalledWith('record_routine_step', expect.objectContaining({ p_step: 'deviceAway', p_done: false }));
  });

  it('does not announce coins again when a routine finished earlier today is ticked again', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({
      who: 'device',
      tables: { child_profiles: [asha] },
      rpcs: {
        todays_routines: () => [{ id: 'r1', name: 'bedtime', steps: ['story'], version: 1, done: ['story'] }],
        record_routine_step: (args) =>
          args.p_done
            ? { done: ['story'], completed: true, coins: 3, earnedNow: false }
            : { done: [], completed: false, coins: 3, earnedNow: false },
      },
    });
    render('/child/routines', client);
    const box = await screen.findByRole('checkbox', { name: /Story time/ });
    await user.click(box);
    await waitFor(() => expect(box).not.toBeChecked());
    await user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(screen.queryByText(/coins/)).not.toBeInTheDocument();
  });

  it('lists several routines to choose from, and says when there are none', async () => {
    const user = userEvent.setup();
    const several = fakeClient({
      who: 'device',
      tables: { child_profiles: [asha] },
      rpcs: {
        todays_routines: () => [
          { id: 'r1', name: 'morning', steps: ['wake'], version: 1, done: ['wake'] },
          { id: 'r2', name: 'bedtime', steps: ['story'], version: 1, done: [] },
        ],
      },
    });
    const { unmount } = render('/child/routines', several.client);
    expect(await screen.findByRole('button', { name: /Morning routine.*all ticked today/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Bedtime routine' }));
    expect(await screen.findByRole('checkbox', { name: /Story time/ })).not.toBeChecked();
    unmount();
    render('/child/routines', fakeClient({ who: 'device', tables: { child_profiles: [asha] }, rpcs: { todays_routines: () => [] } }).client);
    expect(await screen.findByText('No routines yet. A grown-up can add them.')).toBeInTheDocument();
  });

  it("shows the server's coins in the treasure, without a shop yet", async () => {
    render('/child/treasure', fakeClient({ who: 'device', tables: { child_profiles: [asha], coin_ledger: [{ amount: 10 }, { amount: 3 }] } }).client);
    expect(await screen.findByText('13 coins')).toBeInTheDocument();
    expect(screen.getByText(/Spending them on this device is coming soon/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Buy/ })).not.toBeInTheDocument();
  });
});

const published = [
  { id: 'v1', intervention_id: 'PLACEHOLDER_SCREEN_END', kind: 'mission', content: placeholderScreenEnd.body, is_published: true },
  { id: 'v2', intervention_id: 'PLACEHOLDER_TASK_START', kind: 'mission', content: placeholderMission.body, is_published: true },
];

describe("a parent choosing today's plan", () => {
  it('offers published activities, keeps the current plan ticked and saves in the chosen order', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({
      tables: { child_profiles: [asha], intervention_versions: published },
      rpcs: { todays_plan: () => [{ ...planItem('a1'), version: 'v2', completed: true }] },
    });
    render('/account/child/child-1/plan', client);
    expect(await screen.findByRole('heading', { name: "Today's plan for Asha" })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Start your homework/ })).toBeChecked();
    expect(screen.getByText(/done today/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Save today's plan" })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /Switching off kindly/ }));
    expect(screen.getByText('Order: Start your homework → Switching off kindly')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: "Save today's plan" }));
    expect(rpc).toHaveBeenCalledWith('assign_daily_plan', { p_child: 'child-1', p_versions: ['v2', 'v1'] });
    expect(await screen.findByText(/Today's plan is saved/)).toBeInTheDocument();
  });

  it('explains that nothing can be chosen until content is reviewed', async () => {
    render('/account/child/child-1/plan', fakeClient({ tables: { child_profiles: [asha] }, rpcs: { todays_plan: () => [] } }).client);
    expect(await screen.findByText(/No reviewed activities are available yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "Save today's plan" })).not.toBeInTheDocument();
  });

  it('is linked from the child page', async () => {
    render('/account/child/child-1', fakeClient({ tables: { child_profiles: [asha] } }).client);
    expect(await screen.findByRole('link', { name: "Today's plan" })).toHaveAttribute('href', '/account/child/child-1/plan');
    expect(screen.getByRole('link', { name: 'Routines' })).toHaveAttribute('href', '/account/child/child-1/routines');
  });
});

describe("a parent managing the child's routines", () => {
  const existing = { id: 'r1', name: 'morning', steps: ['wake', 'brushTeeth', 'shoes'], version: 4, done: [] };

  it('starts a new routine from a suggestion, using only picture steps', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ tables: { child_profiles: [asha] }, rpcs: { todays_routines: () => [] } });
    render('/account/child/child-1/routines', client);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Which routine' }), 'homework');
    await user.click(screen.getByRole('button', { name: 'Start from a suggested routine' }));
    expect(screen.getByRole('heading', { name: 'Add a routine' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save routine' }));
    expect(rpc).toHaveBeenCalledWith('save_child_routine', {
      p_routine: null,
      p_child: 'child-1',
      p_name: 'homework',
      p_steps: starterRoutines.homework,
      p_version: null,
    });
    expect(await screen.findByText('Routine saved.')).toBeInTheDocument();
  });

  it('reorders, removes and adds steps, sending the version it started from', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ tables: { child_profiles: [asha] }, rpcs: { todays_routines: () => [existing] } });
    render('/account/child/child-1/routines', client);
    const card = within(await screen.findByRole('article', { name: 'Morning routine' }));
    await user.click(card.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Move Shoes on or off up' }));
    await user.click(screen.getByRole('button', { name: 'Remove Get out of bed' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Add a step' }), 'packBag');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: 'Save routine' }));
    expect(rpc).toHaveBeenCalledWith('save_child_routine', {
      p_routine: 'r1',
      p_child: 'child-1',
      p_name: 'morning',
      p_steps: ['shoes', 'brushTeeth', 'packBag'],
      p_version: 4,
    });
  });

  it("explains when another adult changed the routine first, instead of overwriting it", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({
      tables: { child_profiles: [asha] },
      rpcs: { todays_routines: () => [existing], save_child_routine: () => ({ data: null, error: { code: 'P0007', message: 'stale' } }) },
    });
    render('/account/child/child-1/routines', client);
    await user.click(within(await screen.findByRole('article', { name: 'Morning routine' })).getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Save routine' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Another adult changed this routine');
    expect(screen.getByRole('heading', { name: "Asha's routines" })).toBeInTheDocument();
  });

  it('deletes a routine and links to its printable card', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ tables: { child_profiles: [asha] }, rpcs: { todays_routines: () => [existing] } });
    render('/account/child/child-1/routines', client);
    const card = within(await screen.findByRole('article', { name: 'Morning routine' }));
    expect(card.getByRole('link', { name: 'Printable card' })).toHaveAttribute('href', '/account/child/child-1/routines/r1/print');
    await user.click(card.getByRole('button', { name: 'Delete' }));
    expect(rpc).toHaveBeenCalledWith('delete_child_routine', { p_routine: 'r1' });
  });

  it("prints the family's card", async () => {
    const user = userEvent.setup();
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    render('/account/child/child-1/routines/r1/print', fakeClient({ tables: { child_profiles: [asha] }, rpcs: { todays_routines: () => [existing] } }).client);
    expect(await screen.findByRole('heading', { name: 'Morning routine' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Get out of bed'),
      expect.stringContaining('Brush your teeth'),
      expect.stringContaining('Shoes on or off'),
    ]);
    await user.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalled();
    print.mockRestore();
  });
});

describe('demo printable cards', () => {
  it('shows the suggested cards without an account, including the two prototypes', async () => {
    const user = userEvent.setup();
    renderAt('/parent');
    await user.click(screen.getByRole('link', { name: /See the cards/ }));
    expect(await screen.findByRole('heading', { name: 'Morning routine' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Homework start' }));
    expect(await screen.findByRole('heading', { name: 'Homework start' })).toBeInTheDocument();
    expect(screen.getByText('Try one question')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Screen time ending' }));
    expect(await screen.findByText('Choose something to do away from screens')).toBeInTheDocument();
  });

  it('sends an unknown card name to the morning card', async () => {
    renderAt('/parent/card/nonsense');
    expect(await screen.findByRole('heading', { name: 'Morning routine' })).toBeInTheDocument();
  });
});

describe('accessibility of the week 7 screens', () => {
  const check = async (container: HTMLElement) => {
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.passes.length, 'axe ran no checks').toBeGreaterThan(10);
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  };

  it('plan, routines, editor, card and the child screens', async () => {
    const user = userEvent.setup();
    const parent = fakeClient({
      tables: { child_profiles: [asha], intervention_versions: published },
      rpcs: { todays_plan: () => [], todays_routines: () => [{ id: 'r1', name: 'morning', steps: ['wake', 'shoes'], version: 1, done: [] }] },
    });
    let view = render('/account/child/child-1/plan', parent.client);
    await screen.findByRole('heading', { name: "Today's plan for Asha" });
    await check(view.container);
    view.unmount();
    view = render('/account/child/child-1/routines', parent.client);
    await screen.findByRole('heading', { name: "Asha's routines" });
    await check(view.container);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await check(view.container);
    view.unmount();
    view = renderAt('/parent/card/screenEnd');
    await check(view.container);
    view.unmount();
    const device = fakeClient({
      who: 'device',
      tables: { child_profiles: [asha] },
      rpcs: { todays_plan: () => [planItem('a1')], todays_routines: () => [{ id: 'r1', name: 'morning', steps: ['wake'], version: 1, done: [] }] },
    });
    view = render('/child/adventure', device.client);
    await screen.findByRole('heading', { name: "Today's adventure" });
    await check(view.container);
    view.unmount();
    view = render('/child/routines', device.client);
    await screen.findByRole('heading', { name: 'Morning routine' });
    await check(view.container);
  });
});
