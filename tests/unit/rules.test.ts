import { describe, expect, it } from 'vitest';
import { direction, suggestions, type GoalInput, type Signals } from '../../src/features/adapt/rules';
import type { GoalReport } from '../../src/features/progress/report';

// Synthetic signals only.
const quiet: Signals = {
  feelings7: { checkins: 0, worried: 0, cross: 0, tired: 0, distressDays: 0, askedForAdult: 0 },
  activity14: { planned: 0, completed: 0, paused: 0, skipped: 0, digitalCompleted: 0, offlinePlanned: 0, offlineConfirmed: 0 },
  routineDays7: 0,
  pausedUntil: null,
  today: '2026-12-13',
};
const withSignals = (over: { feelings7?: Partial<Signals['feelings7']>; activity14?: Partial<Signals['activity14']>; pausedUntil?: string }): Signals => ({
  ...quiet,
  feelings7: { ...quiet.feelings7, ...over.feelings7 },
  activity14: { ...quiet.activity14, ...over.activity14 },
  pausedUntil: over.pausedUntil ?? null,
});
const report = (baseline: number, current: number): GoalReport => ({
  baseline: { kind: 'middle', value: baseline, count: 3 },
  current: { kind: 'middle', value: current, count: 3 },
  baselineCount: 3,
  currentCount: 3,
  recordedDays: 6,
});
const goal = (metric: GoalInput['metric'], r: GoalReport, observations = 6): GoalInput => ({ id: 'g', metric, report: r, observations });
const codes = (s: Signals, goals: GoalInput[] = []) => suggestions(s, goals).map((x) => x.code);

describe('direction', () => {
  it('compares in the direction the family hopes for, and gives nothing with missing data', () => {
    expect(direction('initiationMinutes', report(15, 6))).toBe('better');
    expect(direction('initiationMinutes', report(6, 15))).toBe('worse');
    expect(direction('reminders', report(3, 3))).toBe('same');
    expect(direction('comfort', report(1, 3))).toBe('better');
    const days = (b: number, c: number): GoalReport => ({
      baseline: { kind: 'days', yes: b, count: 3 },
      current: { kind: 'days', yes: c, count: 7 },
      baselineCount: 3,
      currentCount: 7,
      recordedDays: 10,
    });
    expect(direction('comfortableEnding', days(1, 5))).toBe('better');
    expect(direction('comfortableEnding', days(2, 3))).toBe('worse');
    expect(direction('initiationMinutes', { ...report(1, 1), current: null })).toBeNull();
  });
});

describe('suggestions', () => {
  it('suggests nothing without enough to go on', () => {
    expect(codes(quiet)).toEqual([]);
    expect(codes(withSignals({ activity14: { planned: 4, completed: 0 } }))).toEqual([]);
  });

  it('puts safety first, and never suggests stepping up while the child is distressed', () => {
    const s = withSignals({ feelings7: { distressDays: 3, tired: 3, askedForAdult: 3 }, activity14: { planned: 10, completed: 10 } });
    expect(suggestions(s, [goal('initiationMinutes', report(15, 5))])).toEqual([
      { rule: 'SR_DISTRESS_001', code: 'pauseAndReview', safety: true },
      { rule: 'SR_FATIGUE_001', code: 'offerRest', safety: true },
      { rule: 'SR_HELP_001', code: 'makeTimeToTalk', safety: true },
    ]);
  });

  it('does not ask to pause again while a pause is already on, and holds back step-ups during it', () => {
    const s = withSignals({ feelings7: { distressDays: 4 }, activity14: { planned: 6, completed: 6 }, pausedUntil: '2026-12-15' });
    expect(codes(s)).toEqual([]);
  });

  it('suggests rest when breaks outnumber completions', () => {
    expect(codes(withSignals({ activity14: { planned: 3, paused: 4, completed: 1 } }))).toEqual(['offerRest']);
    expect(codes(withSignals({ activity14: { planned: 3, paused: 4, completed: 4 } }))).toEqual([]);
  });

  it('simplifies on repeated difficulty and keeps going on comfortable success', () => {
    expect(codes(withSignals({ activity14: { planned: 10, completed: 3 } }))).toEqual(['simplify']);
    expect(codes(withSignals({ activity14: { planned: 10, completed: 9, skipped: 3 } }))).toEqual(['simplify']);
    expect(codes(withSignals({ activity14: { planned: 10, completed: 8 } }))).toEqual(['maintainOrStepUp']);
    expect(codes(withSignals({ activity14: { planned: 10, completed: 6 } }))).toEqual([]);
  });

  it('turns goal reports into suggestions, naming the goal', () => {
    const busy = withSignals({ activity14: { digitalCompleted: 5 } });
    expect(suggestions(busy, [goal('initiationMinutes', report(10, 12))])).toEqual([
      { rule: 'AR_OFFLINE_001', code: 'prioritiseRealWorld', safety: false, metric: 'initiationMinutes' },
    ]);
    // Fewer reminders than at the start, but still several: visual cues, not fewer prompts.
    expect(codes(quiet, [goal('reminders', report(6, 3))])).toEqual(['visualCues']);
    expect(codes(quiet, [goal('reminders', report(6, 2))])).toEqual(['reducePrompts']);
    expect(codes(quiet, [goal('initiationMinutes', report(10, 10), 10)])).toEqual(['reviewStrategy']);
    expect(codes(quiet, [goal('initiationMinutes', report(10, 10), 9)])).toEqual([]);
    expect(codes(quiet, [goal('initiationMinutes', { ...report(1, 1), current: null }, 20)])).toEqual([]);
    // Two goals with the same measure give one suggestion per rule and measure.
    expect(codes(quiet, [goal('reminders', report(6, 2)), goal('reminders', report(5, 1))])).toEqual(['reducePrompts']);
  });

  it('lists safety suggestions before adaptation ones', () => {
    const s = withSignals({ feelings7: { tired: 3 }, activity14: { planned: 10, completed: 2 } });
    expect(codes(s, [goal('reminders', report(6, 4))])).toEqual(['offerRest', 'simplify', 'visualCues']);
  });
});
