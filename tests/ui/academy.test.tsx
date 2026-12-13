import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';
import { placeholderLesson, placeholderMission, placeholderOffline } from '../../src/content/placeholder';
import { fakeClient, type Row } from './fakeClient';

// Week 8: Parent Academy, offline practice on the child's device, and an adult confirming it.

const asha = { id: 'child-1', nickname: 'Asha', age_band: '7-8', theme: 'wild' };
const render = (path: string, client?: SupabaseClient) => renderAt(path, initialRewardsState, client);
const lessonRow = { id: 'L4', kind: 'lesson', is_published: true, content: placeholderLesson.body };
const offlineItem = (completed = false, confirmed = false) => ({
  assignment: 'a1',
  version: 'v-off',
  interventionId: 'X',
  kind: 'offline',
  content: placeholderOffline.body,
  completed,
  confirmed,
});
const check = async (container: HTMLElement) => {
  const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.passes.length, 'axe ran no checks').toBeGreaterThan(10);
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
};

describe('Parent Academy', () => {
  it('lists lessons by week with each one’s progress', async () => {
    const week2 = { ...lessonRow, id: 'L2', content: { ...placeholderLesson.body, week: 2, title: { en: 'Positive time together', ml: 'നല്ല സമയം' } } };
    const { client } = fakeClient({
      tables: {
        intervention_versions: [lessonRow, week2],
        parent_lesson_progress: [{ lesson_version_id: 'L4', status: 'completed', practice_result: null }],
      },
    });
    render('/academy', client);
    const links = await screen.findAllByRole('link', { name: /^Week \d/ });
    expect(links.map((l) => l.textContent)).toEqual([
      'Week 2: Positive time together· not started',
      'Week 4: Clear instructions: one manageable step· read',
    ]);
    expect(links[1]).toHaveAttribute('href', '/academy/L4');
    expect(screen.getByText(/not a replacement for professional advice/)).toBeInTheDocument();
  });

  it('says when no reviewed lessons exist yet', async () => {
    render('/academy', fakeClient().client);
    expect(await screen.findByText('No reviewed lessons are available yet.')).toBeInTheDocument();
  });

  it('marks a lesson started on opening, then read, and records how practice went as a code', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({ tables: { intervention_versions: [lessonRow] } });
    render('/academy/L4', client);
    expect(await screen.findByRole('heading', { name: 'Clear instructions: one manageable step' })).toBeInTheDocument();
    expect(screen.getByText('Week 4')).toBeInTheDocument();
    expect(screen.getByText(placeholderLesson.body.practice!.en)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('save_lesson_progress', { p_lesson: 'L4', p_status: 'started', p_practice: null });
    await user.click(screen.getByRole('button', { name: "I've read this lesson" }));
    expect(rpc).toHaveBeenCalledWith('save_lesson_progress', { p_lesson: 'L4', p_status: 'completed', p_practice: null });
    expect(await screen.findByText("You've read this lesson.")).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'It was hard' }));
    expect(rpc).toHaveBeenLastCalledWith('save_lesson_progress', { p_lesson: 'L4', p_status: 'completed', p_practice: 'hard' });
    expect(screen.getByRole('radio', { name: 'It was hard' })).toBeChecked();
    expect(screen.getByText(/a professional can help/)).toBeInTheDocument();
  });

  it('does not restart a lesson already read, and shows a failed save', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({
      tables: {
        intervention_versions: [lessonRow],
        parent_lesson_progress: [{ lesson_version_id: 'L4', status: 'completed', practice_result: 'tried' }],
      },
      rpcs: { save_lesson_progress: () => ({ data: null, error: { code: '22023', message: 'x' } }) },
    });
    render('/academy/L4', client);
    expect(await screen.findByText("You've read this lesson.")).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'We tried it' })).toBeChecked();
    expect(rpc).not.toHaveBeenCalledWith('save_lesson_progress', expect.anything());
    await user.click(screen.getByRole('radio', { name: 'Not yet' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i);
    expect(screen.getByRole('radio', { name: 'We tried it' })).toBeChecked();
  });

  it('sends signed-out visitors to sign in, and the account page links to the academy', async () => {
    const signedOut = fakeClient();
    (signedOut.client.auth.getSession as unknown as { mockResolvedValue: (v: unknown) => void }).mockResolvedValue({ data: { session: null } });
    const { unmount } = render('/academy', signedOut.client);
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeInTheDocument();
    unmount();
    render('/account', fakeClient().client);
    expect(await screen.findByRole('link', { name: /Parent Academy/ })).toHaveAttribute('href', '/academy');
  });

  it('has a demo lesson that saves nothing, linked from the parent page', async () => {
    const user = userEvent.setup();
    const { unmount } = render('/parent');
    expect(await screen.findByRole('link', { name: 'Try a Parent Academy lesson (demo)' })).toHaveAttribute('href', '/parent/academy');
    unmount();
    const { container } = render('/parent/academy');
    expect(await screen.findByText(/Nothing here is saved/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: "I've read this lesson" }));
    expect(screen.getByText("You've read this lesson.")).toBeInTheDocument();
    await check(container);
  });
});

describe('offline practice on the child’s device', () => {
  it('shows the steps; saying it is done records it and waits for a grown-up', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient({
      who: 'device',
      tables: { child_profiles: [asha] },
      rpcs: { todays_plan: () => [offlineItem()], record_activity: () => ({ duplicate: false, completed: true, coins: 0 }) },
    });
    const { container } = render('/child/adventure', client);
    await user.click(await screen.findByRole('button', { name: 'Build a cardboard robot' }));
    expect(screen.getByText('Do this away from the screen:')).toBeInTheDocument();
    expect(screen.getByText('Give your robot a face')).toBeInTheDocument();
    await check(container);
    await user.click(screen.getByRole('button', { name: 'We did it!' }));
    expect(rpc).toHaveBeenCalledWith('record_activity', expect.objectContaining({ p_assignment: 'a1', p_type: 'completed' }));
    expect(await screen.findByText('Great! A grown-up will add your coins.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'We did it!' })).not.toBeInTheDocument();
    expect(screen.queryByText(/coins!/)).not.toBeInTheDocument();
  });

  it('says when the coins are already in', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient({ who: 'device', tables: { child_profiles: [asha] }, rpcs: { todays_plan: () => [offlineItem(true, true)] } });
    render('/child/adventure', client);
    await user.click(await screen.findByRole('button', { name: /Build a cardboard robot/ }));
    expect(screen.getByText('Done, and your coins are in your treasure.')).toBeInTheDocument();
  });
});

describe('a parent confirming offline practice', () => {
  const published: Row[] = [
    { id: 'v-off', intervention_id: 'X', kind: 'offline', is_published: true, status: 'approved', content: placeholderOffline.body },
    { id: 'v-m', intervention_id: 'Y', kind: 'mission', is_published: true, status: 'approved', content: placeholderMission.body },
  ];

  it('offers offline practice in the plan and confirms today’s once the child says it is done', async () => {
    const user = userEvent.setup();
    let confirmed = false;
    const { client, rpc } = fakeClient({
      tables: { child_profiles: [asha], intervention_versions: published },
      rpcs: {
        todays_plan: () => [offlineItem(true, confirmed)],
        confirm_offline_practice: () => ((confirmed = true), { coins: 10, earnedNow: true }),
      },
    });
    const { container } = render('/account/child/child-1/plan', client);
    expect(await screen.findByRole('heading', { name: 'Offline practice today' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Build a cardboard robot/ })).toBeChecked();
    expect(screen.getByText(/your child says it's done/)).toBeInTheDocument();
    await check(container);
    await user.click(screen.getByRole('button', { name: 'Confirm it happened (+10 coins)' }));
    expect(rpc).toHaveBeenCalledWith('confirm_offline_practice', { p_assignment: 'a1' });
    expect(await screen.findByText('Confirmed. 10 coins added.')).toBeInTheDocument();
    expect(await screen.findByText('Coins added')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirm it happened/ })).not.toBeInTheDocument();
  });
});
