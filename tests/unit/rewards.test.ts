import { describe, expect, it } from 'vitest';
import {
  addMenuItem,
  balance,
  buyItem,
  coinValues,
  earn,
  earnedFor,
  initialRewardsState as start,
  removeMenuItem,
  requestReward,
  resolveRequest,
  wearItem,
  type RewardsState,
} from '../../src/engine/rewards';

const rich = (coins: number): RewardsState => ({ ...start, ledger: [{ key: 'seed', amount: coins, reason: 'test' }] });

describe('earning', () => {
  it('credits a finished adventure plus the first-time achievement bonus', () => {
    const s = earn(start, { kind: 'missionFinished', key: 'mission:2026-12-13' });
    expect(balance(s)).toBe(coinValues.missionFinished + coinValues.achievementBonus);
    expect(s.achievements).toEqual(['firstStepHero']);
    expect(earnedFor(s, 'mission:2026-12-13')).toHaveLength(2);
  });

  it('never credits the same event twice', () => {
    const once = earn(start, { kind: 'missionFinished', key: 'mission:2026-12-13' });
    expect(earn(once, { kind: 'missionFinished', key: 'mission:2026-12-13' })).toBe(once);
  });

  it('awards each achievement bonus only once', () => {
    let s = earn(start, { kind: 'missionFinished', key: 'mission:day1' });
    s = earn(s, { kind: 'missionFinished', key: 'mission:day2' });
    expect(balance(s)).toBe(2 * coinValues.missionFinished + coinValues.achievementBonus);
    expect(earnedFor(s, 'mission:day2')).toHaveLength(1);
  });

  it('unlocks Offline Adventurer from a parent-confirmed offline mission only', () => {
    const tried = earn(start, { kind: 'parentAward', key: 'p1', reason: 'triedHard' });
    expect(tried.achievements).toEqual([]);
    const offline = earn(tried, { kind: 'parentAward', key: 'p2', reason: 'offlineMission' });
    expect(offline.achievements).toEqual(['offlineAdventurer']);
  });
});

describe('avatar items', () => {
  it('buys and wears an item when the child has enough coins', () => {
    const s = buyItem(rich(10), 'cap');
    expect(s.owned).toEqual(['cap']);
    expect(s.equipped).toBe('cap');
    expect(balance(s)).toBe(5);
  });

  it('refuses a purchase that would take the balance below zero', () => {
    const s = rich(4);
    expect(buyItem(s, 'cap')).toBe(s);
  });

  it('never charges twice for an item already owned', () => {
    const s = buyItem(rich(20), 'cap');
    expect(buyItem(s, 'cap')).toBe(s);
  });

  it('wears only owned items and can take them off', () => {
    const s = buyItem(rich(20), 'cap');
    expect(wearItem(s, 'crown')).toBe(s);
    expect(wearItem(s, null).equipped).toBeNull();
  });
});

describe('real-world rewards', () => {
  it('reserves coins when asked, and keeps them spent when given', () => {
    let s = requestReward(rich(10), 'familyGame', 'r1');
    expect(balance(s)).toBe(0);
    expect(s.requests[0]?.status).toBe('pending');
    s = resolveRequest(s, 'r1', 'given');
    expect(balance(s)).toBe(0);
    expect(s.requests[0]?.status).toBe('given');
  });

  it('returns the coins when the parent declines', () => {
    const s = resolveRequest(requestReward(rich(10), 'familyGame', 'r1'), 'r1', 'declined');
    expect(balance(s)).toBe(10);
  });

  it('resolves a request only once, so a refund cannot be repeated', () => {
    const declined = resolveRequest(requestReward(rich(10), 'familyGame', 'r1'), 'r1', 'declined');
    expect(resolveRequest(declined, 'r1', 'declined')).toBe(declined);
    expect(resolveRequest(declined, 'r1', 'given')).toBe(declined);
  });

  it('refuses a request the child cannot afford or a repeated request id', () => {
    const poor = rich(9);
    expect(requestReward(poor, 'familyGame', 'r1')).toBe(poor);
    const once = requestReward(rich(30), 'familyGame', 'r1');
    expect(requestReward(once, 'familyGame', 'r1')).toBe(once);
  });

  it('lets a parent add and remove rewards within limits', () => {
    const added = addMenuItem(start, 'c1', '  Bake a cake together ', 8);
    expect(added.menu.at(-1)).toEqual({ id: 'c1', label: 'Bake a cake together', cost: 8 });
    expect(addMenuItem(start, 'c2', '   ', 8)).toBe(start);
    expect(addMenuItem(start, 'c3', 'Free', 0)).toBe(start);
    expect(addMenuItem(start, 'c4', 'Too much', 101)).toBe(start);
    expect(addMenuItem(start, 'c5', 'Half', 2.5)).toBe(start);
    expect(removeMenuItem(added, 'c1').menu).toEqual(start.menu);
  });

  it('keeps an existing request when its reward is removed from the list', () => {
    const s = removeMenuItem(requestReward(rich(10), 'familyGame', 'r1'), 'familyGame');
    expect(s.requests).toHaveLength(1);
    expect(balance(resolveRequest(s, 'r1', 'declined'))).toBe(10);
  });
});
