import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';
import type { Signals } from '../../src/features/adapt/rules';
import { fakeClient, type Row } from './fakeClient';

// Week 10: suggestions, pausing new activities, and getting help. Synthetic data only.

const asha = { id: 'child-1', nickname: 'Asha', age_band: '7-8', theme: 'wild' };
const today = '2026-12-13';
const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const quiet: Signals = {
  feelings7: { checkins: 0, worried: 0, cross: 0, tired: 0, distressDays: 0, askedForAdult: 0 },
  activity14: { planned: 0, completed: 0, paused: 0, skipped: 0, digitalCompleted: 0, offlinePlanned: 0, offlineConfirmed: 0 },
  routineDays7: 0,
  pausedUntil: null,
  today,
};
const render = (client: SupabaseClient, path = '/account/child/child-1/support') => renderAt(path, initialRewardsState, client);
const setup = (signals: Signals | (() => Signals), tables: Record<string, Row[]> = {}, rpcs: Record<string, (args: Record<string, unknown>) => unknown> = {}) =>
  fakeClient({ tables: { child_profiles: [asha], ...tables }, rpcs: { adaptation_signals: typeof signals === 'function' ? signals : () => signals, ...rpcs } });

describe('suggestions and support', () => {
  it('shows safety suggestions first, names goals, and always shows where to get help', async () => {
    const signals = { ...quiet, feelings7: { ...quiet.feelings7, distressDays: 3 }, activity14: { ...quiet.activity14, planned: 10, completed: 2 } };
    const { client } = setup(signals, {
      functional_goals: [
        { id: 'g1', child_id: 'child-1', metric: 'reminders', status: 'active' },
        // Paused: ten unchanged days would suggest a review if paused goals counted.
        { id: 'g2', child_id: 'child-1', metric: 'initiationMinutes', status: 'paused' },
      ],
      functional_observations: [
        ...[10, 9, 8, 2, 1, 0].map((n, i) => ({ child_id: 'child-1', goal_id: 'g1', observed_on: day(n), value: [6, 6, 6, 4, 4, 4][i] })),
        ...[13, 12, 11, 10, 9, 8, 7, 6, 5, 4].map((n) => ({ child_id: 'child-1', goal_id: 'g2', observed_on: day(n), value: 10 })),
      ],
    });
    const { container } = render(client);
    expect(await screen.findByRole('heading', { name: 'Suggestions and support for Asha' })).toBeInTheDocument();
    const items = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(items).toEqual(['Pause and take stock', 'Make activities simpler', 'Try a picture cue']);
    expect(screen.getByText('Safety first')).toBeInTheDocument();
    expect(screen.getByText('About: Reminders needed')).toBeInTheDocument();
    expect(screen.getByText('Rule SR_DISTRESS_001')).toBeInTheDocument();
    const help = screen.getByRole('region', { name: 'Getting help' });
    expect(within(help).getByText(/call 112/)).toBeInTheDocument();
    expect(within(help).getByText(/Never stop medication/)).toBeInTheDocument();
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  it('says when there is nothing to suggest yet', async () => {
    render(setup(quiet).client);
    expect(await screen.findByText(/No suggestions right now/)).toBeInTheDocument();
  });

  it('pauses new activities with a coded reason and length, then resumes them', async () => {
    const user = userEvent.setup();
    let pausedUntil: string | null = null;
    const { client, rpc } = setup(() => ({ ...quiet, pausedUntil }), {}, {
      pause_activities: (args) => ((pausedUntil = day(-((args.p_days as number) - 1))), pausedUntil),
      resume_activities: () => ((pausedUntil = null), null),
    });
    render(client);
    await screen.findByRole('heading', { name: 'Pause new activities' });
    await user.selectOptions(screen.getByLabelText(/^Why/), "There's been more conflict");
    await user.selectOptions(screen.getByLabelText('For how long'), '3 days');
    await user.click(screen.getByRole('button', { name: 'Pause new activities' }));
    expect(rpc).toHaveBeenCalledWith('pause_activities', { p_child: 'child-1', p_days: 3, p_reason: 'conflict' });
    expect(await screen.findByRole('heading', { name: 'New activities are paused' })).toBeInTheDocument();
    expect(screen.getByText(/Until Tue 15 Dec/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Resume activities now' }));
    expect(rpc).toHaveBeenCalledWith('resume_activities', { p_child: 'child-1' });
    expect(await screen.findByText('Activities are back on.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Pause new activities' })).toBeInTheDocument();
  });

  it('keeps the help section when suggestions cannot be loaded', async () => {
    render(setup(quiet, {}, { adaptation_signals: () => ({ data: null, error: { code: 'x', message: 'down' } }) }).client);
    expect(await screen.findByText(/can't be loaded right now/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Getting help' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause new activities' })).not.toBeInTheDocument();
  });

  it('the plan page explains a paused plan, and the child page links here', async () => {
    const user = userEvent.setup();
    const published = [{ id: 'v1', intervention_id: 'X', kind: 'mission', is_published: true, content: { title: { en: 'Start your homework', ml: 'x' }, steps: [{ en: 'a', ml: 'a' }], ageBands: ['7-8'], coins: 10 } }];
    const plan = setup(quiet, { intervention_versions: published }, { todays_plan: () => [], assign_daily_plan: () => ({ data: null, error: { code: '55000', message: 'paused' } }) });
    const { unmount } = render(plan.client, '/account/child/child-1/plan');
    await user.click(await screen.findByRole('checkbox', { name: /Start your homework/ }));
    await user.click(screen.getByRole('button', { name: "Save today's plan" }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/paused for now/);
    unmount();
    render(setup(quiet).client, '/account/child/child-1');
    expect(await screen.findByRole('link', { name: 'Suggestions and support' })).toHaveAttribute('href', '/account/child/child-1/support');
  });
});
