import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderAt } from '../render';
import { initialRewardsState } from '../../src/engine/rewards';
import { placeholderMission } from '../../src/content/placeholder';
import { deviceDay, memoryStore, type KeyValueStore } from '../../src/features/sync/localStore';
import { resetPwa } from '../../src/app/pwa';
import { fakeClient, type Row } from './fakeClient';

// Week 11: child mode on a device without internet, and uploading what it saved once it is back.

const asha = { id: 'child-1', nickname: 'Asha', age_band: '7-8', theme: 'wild' };
const render = (path: string, client: SupabaseClient, store: KeyValueStore) => renderAt(path, initialRewardsState, client, store);
const planItem = { assignment: 'a1', version: 'v-a1', interventionId: 'X', kind: 'mission', content: placeholderMission.body, completed: false };
const steps = ['deviceAway', 'chooseNext'];
const reconnect = async (net: { up: boolean }) => {
  net.up = true;
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
};
const calls = (rpc: ReturnType<typeof vi.fn>, name: string) => rpc.mock.calls.filter(([n]) => n === name).map(([, args]) => args as Record<string, unknown>);

afterEach(() => resetPwa());

function device(extra: { ledger?: Row[]; refuse?: boolean } = {}) {
  const done: string[] = [];
  const ledger = extra.ledger ?? [];
  return fakeClient({
    who: 'device',
    tables: { child_profiles: [asha], coin_ledger: ledger },
    rpcs: {
      todays_plan: () => [planItem],
      todays_routines: () => [{ id: 'r1', name: 'screenEnd', steps, version: 1, done: [...done] }],
      record_routine_step: (args) => {
        if (extra.refuse) return { data: null, error: { code: '42501', message: 'revoked' } };
        const step = args.p_step as string;
        if (args.p_done) done.push(step);
        else done.splice(done.indexOf(step), 1);
        return { done: [...done], completed: done.length === steps.length, coins: 0, earnedNow: false };
      },
      record_activity: (args) => {
        if (args.p_type !== 'completed') return { duplicate: false, completed: false, coins: 0 };
        ledger.push({ amount: 10 });
        return { duplicate: false, completed: true, coins: 10 };
      },
    },
  });
}

describe('child mode offline', () => {
  it('keeps routine ticks made offline and uploads them in order when the internet is back', async () => {
    const user = userEvent.setup();
    const store = memoryStore();
    const { client, rpc, net } = device();
    // Seen once online, so the device has its own copy of today's routines.
    const first = render('/child/routines', client, store);
    expect(await screen.findByRole('heading', { name: 'Screen time ending' })).toBeInTheDocument();
    first.unmount();

    net.up = false;
    render('/child/routines', client, store);
    expect(await screen.findByRole('heading', { name: 'Screen time ending' })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Put the device in its place/ }));
    await user.click(screen.getByRole('checkbox', { name: /Put the device in its place/ }));
    await user.click(screen.getByRole('checkbox', { name: /Put the device in its place/ }));
    expect(screen.getByRole('checkbox', { name: /Put the device in its place/ })).toBeChecked();
    expect(await screen.findByText(/3 changes saved on this device, waiting to upload/)).toBeInTheDocument();
    expect((await axe.run(document.body)).violations).toEqual([]);

    rpc.mockClear();
    await reconnect(net);
    await waitFor(() => expect(screen.queryByText(/waiting to upload/)).not.toBeInTheDocument());
    expect(calls(rpc, 'record_routine_step').map((a) => a.p_done)).toEqual([true, false, true]);
    // Each upload keeps the id it was given when the child ticked, so a resend is harmless.
    expect(new Set(calls(rpc, 'record_routine_step').map((a) => a.p_event)).size).toBe(3);
    expect(rpc).toHaveBeenCalledWith('device_seen');
    expect(screen.getByRole('checkbox', { name: /Put the device in its place/ })).toBeChecked();
  });

  it('opens today’s plan and greets the child by name from the device’s copy, and uploads the finished activity later', async () => {
    const user = userEvent.setup();
    const store = memoryStore();
    const { client, rpc, net } = device();
    const online = render('/child', client, store);
    expect(await screen.findByRole('heading', { name: 'Hi, Asha!' })).toBeInTheDocument();
    await waitFor(async () => expect(await store.get('cache:profile')).toBeTruthy());
    online.unmount();
    const plan = render('/child/adventure', client, store);
    expect(await screen.findByRole('button', { name: 'Start your homework' })).toBeInTheDocument();
    await waitFor(async () => expect(await store.get('cache:plan')).toBeTruthy());
    plan.unmount();

    net.up = false;
    const home = render('/child', client, store);
    expect(await screen.findByRole('heading', { name: 'Hi, Asha!' })).toBeInTheDocument();
    home.unmount();
    render('/child/adventure', client, store);
    await user.click(await screen.findByRole('button', { name: 'Start your homework' }));
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('Saved on this device. It will be sent when the internet is back.')).toBeInTheDocument();
    expect(screen.queryByText(/coins!/)).not.toBeInTheDocument();

    rpc.mockClear();
    await reconnect(net);
    await waitFor(() => expect(calls(rpc, 'record_activity').map((a) => a.p_type)).toEqual(['started', 'completed']));
    // The coin balance comes from the server once the upload has landed.
    expect(await screen.findByRole('link', { name: /10 coins/ })).toBeInTheDocument();
  });

  it('shows nothing from yesterday as today, and says so gently when there is no copy', async () => {
    const store = memoryStore();
    await store.set('owner', 'dev');
    await store.set('cache:plan', { day: '2000-01-01', value: [planItem] });
    const { client, net } = device();
    net.up = false;
    render('/child/adventure', client, store);
    expect(await screen.findByText("Today's adventure can't be loaded right now.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start your homework' })).not.toBeInTheDocument();
  });

  it('a new change waits behind older ones, so they arrive in the order they were made', async () => {
    const user = userEvent.setup();
    const store = memoryStore();
    await store.set('owner', 'dev');
    await store.set('cache:routines', { day: deviceDay(), value: [{ id: 'r1', name: 'screenEnd', steps, version: 1, done: ['chooseNext'] }] });
    const older = { p_event: 'older', p_routine: 'r1', p_step: 'chooseNext', p_done: true, p_client_time: new Date().toISOString() };
    await store.set('outbox', [{ id: 'older', rpc: 'record_routine_step', args: older, queuedAt: older.p_client_time }]);
    const { client, rpc, net } = device();
    net.up = false;
    render('/child/routines', client, store);
    expect(await screen.findByRole('heading', { name: 'Screen time ending' })).toBeInTheDocument();
    // The connection is back, but the device has not noticed yet.
    net.up = true;
    rpc.mockClear();
    await user.click(screen.getByRole('checkbox', { name: /Put the device in its place/ }));
    await waitFor(() => expect(calls(rpc, 'record_routine_step').map((a) => a.p_step)).toEqual(['chooseNext', 'deviceAway']));
  });

  it('drops a change the server refuses instead of retrying it forever', async () => {
    const user = userEvent.setup();
    const store = memoryStore();
    const { client, rpc } = device({ refuse: true });
    render('/child/routines', client, store);
    await user.click(await screen.findByRole('checkbox', { name: /Put the device in its place/ }));
    await waitFor(() => expect(calls(rpc, 'record_routine_step')).toHaveLength(1));
    expect(await store.get('outbox')).toBeUndefined();
    expect(screen.queryByText(/waiting to upload/)).not.toBeInTheDocument();
  });
});

describe('the device’s saved data', () => {
  it('is cleared when the device is unlinked', async () => {
    const store = memoryStore();
    await store.set('owner', 'dev');
    await store.set('cache:profile', { day: '2026-12-13', value: asha });
    const { client } = fakeClient({ who: 'device', tables: { child_profiles: [] } });
    render('/child', client, store);
    expect(await screen.findByRole('heading', { name: "This device isn't linked" })).toBeInTheDocument();
    await waitFor(async () => expect(await store.get('cache:profile')).toBeUndefined());
  });

  it('belongs to one device identity: another account never sees it', async () => {
    const store = memoryStore();
    await store.set('owner', 'someone-else');
    await store.set('outbox', [{ id: 'x', rpc: 'record_feeling', args: {}, queuedAt: '2026-12-13T10:00:00Z' }]);
    const { client, rpc } = device();
    render('/child', client, store);
    expect(await screen.findByRole('heading', { name: 'Hi, Asha!' })).toBeInTheDocument();
    await waitFor(async () => expect(await store.get('owner')).toBe('dev'));
    expect(await store.get('outbox')).toBeUndefined();
    expect(rpc).not.toHaveBeenCalledWith('record_feeling', expect.anything());
  });

  it('warns before an adult signs in on a device with changes not yet uploaded', async () => {
    const store = memoryStore();
    await store.set('owner', 'dev');
    await store.set('outbox', [
      { id: 'x', rpc: 'record_feeling', args: {}, queuedAt: '2026-12-13T10:00:00Z' },
      { id: 'y', rpc: 'record_feeling', args: {}, queuedAt: '2026-12-13T10:01:00Z' },
    ]);
    const { client, net } = device();
    net.up = false;
    render('/signin', client, store);
    expect(await screen.findByText(/This device has 2 changes that have not been uploaded yet/)).toBeInTheDocument();
  });
});

describe('installing and updating', () => {
  it('offers a new version outside activities, and applies it only when asked', async () => {
    const user = userEvent.setup();
    const apply = vi.fn();
    resetPwa({ updateReady: true }, apply);
    const { client } = device();
    const store = memoryStore();
    const activity = render('/child/adventure', client, store);
    expect(await screen.findByRole('button', { name: 'Start your homework' })).toBeInTheDocument();
    expect(screen.queryByText('A new version of FocusQuest is ready.')).not.toBeInTheDocument();
    activity.unmount();

    render('/settings', client, store);
    await user.click(await screen.findByRole('button', { name: 'Update now' }));
    expect(apply).toHaveBeenCalledOnce();
  });

  it('explains installing when the browser has no install button', async () => {
    render('/settings', device().client, memoryStore());
    expect(await screen.findByRole('heading', { name: 'This device' })).toBeInTheDocument();
    expect(screen.getByText(/Use your browser's menu to install it/)).toBeInTheDocument();
    expect(await screen.findByText('Everything on this device has been uploaded.')).toBeInTheDocument();
  });
});

describe('adults see when each device last connected', () => {
  it('on the child’s page', async () => {
    const seen = new Date(Date.now() - 3 * 24 * 3_600_000).toISOString();
    const { client } = fakeClient({
      tables: {
        child_profiles: [asha],
        child_device_sessions: [
          { id: 's1', child_id: 'child-1', label: 'Tablet', linked_by: 'me', linked_at: '2026-12-01T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', revoked_at: null, last_seen_at: seen },
          { id: 's2', child_id: 'child-1', label: 'Laptop', linked_by: 'me', linked_at: '2026-12-01T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', revoked_at: null, last_seen_at: null },
        ],
      },
    });
    render('/account/child/child-1', client, memoryStore());
    expect(await screen.findByText(/last connected 3 days ago/)).toBeInTheDocument();
    expect(screen.getByText(/not connected yet/)).toBeInTheDocument();
  });
});
