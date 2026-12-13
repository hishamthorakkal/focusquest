import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';
import { placeholderMission } from '../../src/content/placeholder';

const item = (over: Record<string, unknown>) => ({
  id: 'v1',
  intervention_id: 'PLACEHOLDER_TASK_START',
  version: 1,
  kind: 'mission',
  content: placeholderMission.body,
  status: 'in_review',
  is_published: false,
  created_at: '2026-12-13T08:00:00Z',
  mine: false,
  reviews: [],
  ...over,
});

function fakeClient(roles: string[], queue: unknown[], { error = null as { code: string } | null } = {}) {
  const rpc = vi.fn(async (name: string) => {
    if (name === 'my_staff_roles') return { data: roles, error: null };
    if (name === 'content_review_queue') return { data: queue, error: null };
    return { data: null, error };
  });
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: 'me', email: 'r@example.test', is_anonymous: false } } } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: vi.fn(async () => ({ error: null })),
  };
  return { client: { auth, rpc } as unknown as SupabaseClient, rpc };
}

const render = (client: SupabaseClient) => renderAt('/review', initialRewardsState, client);
const card = async (name: RegExp | string) => within(await screen.findByRole('article', { name }));

describe('content review screen', () => {
  it('is for staff only', async () => {
    render(fakeClient([], []).client);
    expect(await screen.findByText("This page is for FocusQuest's content reviewers.")).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows both languages and the trail, and offers only the reviewer’s own stages', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient(
      ['clinical_reviewer'],
      [item({ reviews: [{ stage: 'safety', decision: 'approved', at: '2026-12-13T09:00:00Z', mine: false }] })],
    );
    render(client);
    const c = await card('PLACEHOLDER_TASK_START, version 1');
    expect(c.getByText('Start your homework')).toBeInTheDocument();
    expect(c.getByText('ഗൃഹപാഠം തുടങ്ങാം').closest('[lang]')).toHaveAttribute('lang', 'ml');
    expect(c.getByText(/Safety:/).parentElement).toHaveTextContent('Safety: approved');
    expect(c.getByText(/Clinical:/).parentElement).toHaveTextContent('Clinical: waiting');
    expect(c.queryByRole('button', { name: 'Approve: Safety' })).not.toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Approve: Language' })).not.toBeInTheDocument();
    await user.click(c.getByRole('button', { name: 'Approve: Clinical' }));
    expect(rpc).toHaveBeenCalledWith('record_content_review', { p_version: 'v1', p_stage: 'clinical', p_decision: 'approved' });
    expect(await screen.findByText('Review saved.')).toBeInTheDocument();
  });

  it("does not offer review of the reviewer's own submission", async () => {
    render(fakeClient(['admin', 'clinical_reviewer'], [item({ mine: true })]).client);
    const c = await card(/version 1/);
    expect(c.getByText("You submitted this version, so you can't review it.")).toBeInTheDocument();
    expect(c.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
  });

  it('explains server refusals, such as an old sign-in', async () => {
    const user = userEvent.setup();
    render(fakeClient(['safety_reviewer'], [item({})], { error: { code: 'P0005' } }).client);
    await user.click((await card(/version 1/)).getByRole('button', { name: 'Request changes: Safety' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('sign in again');
  });

  it('lets an admin publish, roll back and unpublish approved versions only', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient(
      ['admin'],
      [
        item({ id: 'v2', version: 2, status: 'approved', is_published: true }),
        item({ id: 'v1', version: 1, status: 'approved' }),
        item({ id: 'v3', version: 3 }),
      ],
    );
    render(client);
    const v1 = await card('PLACEHOLDER_TASK_START, version 1');
    await user.click(v1.getByRole('button', { name: 'Roll back to this version' }));
    expect(rpc).toHaveBeenCalledWith('publish_content_version', { p_version: 'v1' });
    const v2 = await card('PLACEHOLDER_TASK_START, version 2');
    await user.click(v2.getByRole('button', { name: 'Unpublish' }));
    expect(rpc).toHaveBeenCalledWith('unpublish_content', { p_intervention: 'PLACEHOLDER_TASK_START' });
    const v3 = await card('PLACEHOLDER_TASK_START, version 3');
    expect(v3.queryByRole('button', { name: /Publish/ })).not.toBeInTheDocument();
  });

  it('checks a new version before sending it', async () => {
    const user = userEvent.setup();
    const { client, rpc } = fakeClient(['admin'], []);
    render(client);
    const id = await screen.findByRole('textbox', { name: /Item id/ });
    const content = screen.getByRole('textbox', { name: 'Content (JSON)' });
    await user.type(id, 'bad id');
    await user.click(content);
    await user.paste(JSON.stringify({ ...placeholderMission.body, coins: 99, diagnosis: 'x' }));
    await user.click(screen.getByRole('button', { name: 'Submit for review' }));
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('item id must start');
    expect(alert).toHaveTextContent('Remove fields');
    expect(alert).toHaveTextContent('coins from 0 to 50');
    expect(rpc).not.toHaveBeenCalledWith('submit_content_version', expect.anything());

    await user.clear(id);
    await user.type(id, 'PLACEHOLDER_TASK_START');
    await user.clear(content);
    await user.paste(JSON.stringify(placeholderMission.body));
    await user.click(screen.getByRole('button', { name: 'Submit for review' }));
    expect(rpc).toHaveBeenCalledWith('submit_content_version', {
      p_intervention: 'PLACEHOLDER_TASK_START',
      p_kind: 'mission',
      p_content: placeholderMission.body,
    });
  });

  it('has no detectable accessibility problems', async () => {
    const { container } = render(
      fakeClient(
        ['admin', 'clinical_reviewer'],
        [item({}), item({ id: 'v0', version: 2, status: 'approved', is_published: true })],
      ).client,
    );
    await screen.findByRole('article', { name: /version 1/ });
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.passes.length).toBeGreaterThan(10);
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
