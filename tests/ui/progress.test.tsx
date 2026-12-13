import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';
import { fakeClient, type Row } from './fakeClient';

// Week 9: a family's goals, quick observations and the start/now report. Synthetic data only.

const asha = { id: 'child-1', nickname: 'Asha', age_band: '7-8', theme: 'wild' };
const today = '2026-12-13';
const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const render = (client: SupabaseClient) => renderAt('/account/child/child-1/progress', initialRewardsState, client);
const goal = (over: Row = {}) => ({ id: 'g1', child_id: 'child-1', metric: 'initiationMinutes', moment: 'homework', target: 5, status: 'active', version: 1, ...over });
const ob = (n: number, value: number, over: Row = {}) => ({ id: `o${n}`, child_id: 'child-1', goal_id: 'g1', observed_on: day(n), value, context: null, ...over });

const setup = (tables: Record<string, Row[]>, rpcs: Record<string, (args: Record<string, unknown>) => unknown> = {}) =>
  fakeClient({ tables: { child_profiles: [asha], ...tables }, rpcs: { family_today: () => today, ...rpcs } });

describe('goals and progress', () => {
  it('shows the start and now values with missing data marked, never a percentage', async () => {
    const { client } = setup({
      functional_goals: [goal(), goal({ id: 'g2', metric: 'comfortableEnding', moment: 'screenEnd', target: null })],
      functional_observations: [ob(12, 15), ob(11, 20), ob(10, 12), ob(3, 7, { context: 'tired' }), ob(2, 5), ob(0, 6), ob(1, 1, { goal_id: 'g2' })],
    });
    const { container } = render(client);
    expect(await screen.findByRole('heading', { name: 'Goals and progress for Asha' })).toBeInTheDocument();
    const homework = screen.getByRole('article', { name: 'Time to get started · Homework start' });
    expect(within(homework).getByText('Start').nextElementSibling).toHaveTextContent('15 minutes');
    expect(within(homework).getByText('Now').nextElementSibling).toHaveTextContent('6 minutes');
    expect(within(homework).getByText('Your aim').nextElementSibling).toHaveTextContent('5 minutes');
    expect(within(homework).getByText('Recorded on 6 of the last 14 days.')).toBeInTheDocument();
    expect(within(homework).getByText(/7 minutes · Tired/)).toBeInTheDocument();
    const screenEnd = screen.getByRole('article', { name: 'A calm ending to screen time · Screen time ending' });
    expect(within(screenEnd).getByText('Not enough yet: 1 of 3 days recorded')).toBeInTheDocument();
    expect(within(screenEnd).getByText('Shown once the start is recorded')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/%/);
    // Two active goals: no form to add a third.
    expect(screen.getByText(/Two goals are active/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Add a goal' })).not.toBeInTheDocument();
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  it('records a day in a few taps, and asks before replacing an existing value', async () => {
    const user = userEvent.setup();
    let taken = true;
    const { client, rpc } = setup(
      { functional_goals: [goal()], functional_observations: [ob(1, 9)] },
      {
        record_observation: (args) =>
          taken && !args.p_replace ? { data: null, error: { code: '23505', message: 'dup' } } : ((taken = true), null),
      },
    );
    render(client);
    const form = within(await screen.findByRole('article', { name: /Time to get started/ }));
    await user.selectOptions(form.getByLabelText('Day'), 'Yesterday');
    await user.type(form.getByLabelText('How many minutes before your child started?'), '4');
    await user.selectOptions(form.getByLabelText(/What kind of day/), 'Busy day');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(rpc).toHaveBeenCalledWith('record_observation', {
      p_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      p_goal: 'g1',
      p_date: day(1),
      p_value: 4,
      p_context: 'busyDay',
      p_replace: false,
    });
    expect(await form.findByText('That day already has a value.')).toBeInTheDocument();
    await user.click(form.getByRole('button', { name: "Replace that day's value" }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('record_observation', expect.objectContaining({ p_date: day(1), p_value: 4, p_replace: true }));
  });

  it('checks the value before sending it', async () => {
    const user = userEvent.setup();
    const { client, rpc } = setup({ functional_goals: [goal()] });
    render(client);
    const form = within(await screen.findByRole('article', { name: /Time to get started/ }));
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(form.getByRole('alert')).toHaveTextContent('Enter a whole number from 0 to 120.');
    await user.type(form.getByLabelText('How many minutes before your child started?'), '121');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(rpc).not.toHaveBeenCalledWith('record_observation', expect.anything());
  });

  it('offers labelled choices for comfort and yes/no measures', async () => {
    const user = userEvent.setup();
    const { client, rpc } = setup({ functional_goals: [goal({ metric: 'comfort', target: null })] });
    render(client);
    const form = within(await screen.findByRole('article', { name: /How comfortable/ }));
    await user.click(form.getByRole('radio', { name: 'Comfortable' }));
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(rpc).toHaveBeenCalledWith('record_observation', expect.objectContaining({ p_value: 3, p_date: today, p_context: null }));
  });

  it('adds a goal with the suggested moment, and handles pausing and a change made elsewhere', async () => {
    const user = userEvent.setup();
    const { client, rpc } = setup(
      { functional_goals: [goal()] },
      { save_goal: (args) => (args.p_goal ? { data: null, error: { code: 'P0007', message: 'stale' } } : { id: 'g9', version: 1 }) },
    );
    render(client);
    await screen.findByRole('heading', { name: 'Add a goal' });
    await user.click(screen.getByRole('button', { name: 'Add goal' }));
    expect(screen.getByText('Choose what to notice.')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'A calm ending to screen time' }));
    expect(screen.getByLabelText('When')).toHaveValue('screenEnd');
    expect(screen.queryByLabelText('Your aim (optional)')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add goal' }));
    expect(rpc).toHaveBeenCalledWith('save_goal', {
      p_goal: null,
      p_child: 'child-1',
      p_metric: 'comfortableEnding',
      p_moment: 'screenEnd',
      p_target: null,
      p_status: 'active',
      p_version: null,
    });
    expect(await screen.findByText(/Goal added/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Pause goal' }));
    expect(rpc).toHaveBeenCalledWith('save_goal', expect.objectContaining({ p_goal: 'g1', p_status: 'paused', p_version: 1 }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed/i);
  });

  it('deletes a recorded day, and hides the form on a paused goal', async () => {
    const user = userEvent.setup();
    const { client, rpc } = setup({ functional_goals: [goal({ status: 'paused' })], functional_observations: [ob(2, 9)] });
    render(client);
    const card = within(await screen.findByRole('article', { name: /Time to get started/ }));
    expect(card.getByText('Paused')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Resume goal' })).toBeInTheDocument();
    await user.click(card.getByText('Recent days'));
    await user.click(card.getByRole('button', { name: /^Delete / }));
    expect(rpc).toHaveBeenCalledWith('delete_observation', { p_id: 'o2' });
    expect(await screen.findByText('Deleted.')).toBeInTheDocument();
  });

  it('says so when goals cannot be loaded, and the child page links here', async () => {
    const down = setup({}, { family_today: () => ({ data: null, error: { code: 'x', message: 'down' } }) });
    const { unmount } = render(down.client);
    expect(await screen.findByText(/can't be loaded right now/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Add a goal' })).not.toBeInTheDocument();
    unmount();
    renderAt('/account/child/child-1', initialRewardsState, setup({}).client);
    expect(await screen.findByRole('link', { name: 'Goals and progress' })).toHaveAttribute('href', '/account/child/child-1/progress');
  });
});
