import { describe, expect, it } from 'vitest';
import { goalReport, median } from '../../src/features/progress/report';

// Synthetic observations only. `daysAgo` makes dates relative to a fixed "today".
const today = '2026-12-13';
const day = (daysAgo: number) => new Date(Date.parse(`${today}T00:00:00Z`) - daysAgo * 86_400_000).toISOString().slice(0, 10);
const obs = (pairs: [number, number][]) => pairs.map(([daysAgo, value]) => ({ observed_on: day(daysAgo), value }));

describe('median', () => {
  it('takes the middle value, or halfway between the two middle values', () => {
    expect(median([15, 3, 9])).toBe(9);
    expect(median([4, 5, 1, 8])).toBe(4.5);
  });
});

describe('goal report', () => {
  it('marks both values missing until there are enough observations', () => {
    const r = goalReport('initiationMinutes', obs([[3, 15], [2, 14]]), today);
    expect(r).toEqual({ baseline: null, current: null, baselineCount: 2, currentCount: 0, recordedDays: 2 });
  });

  it('uses the first three days as the start and later recent days as now', () => {
    const r = goalReport('initiationMinutes', obs([[12, 15], [11, 20], [10, 12], [3, 7], [2, 5], [0, 6]]), today);
    expect(r.baseline).toEqual({ kind: 'middle', value: 15, count: 3 });
    expect(r.current).toEqual({ kind: 'middle', value: 6, count: 3 });
    expect(r.recordedDays).toBe(6);
  });

  it('does not count the start days again as now, and says how many more are needed', () => {
    const r = goalReport('reminders', obs([[5, 6], [4, 6], [3, 5], [1, 2], [0, 2]]), today);
    expect(r.baseline).toEqual({ kind: 'middle', value: 6, count: 3 });
    expect(r.current).toBeNull();
    expect(r.currentCount).toBe(2);
  });

  it('ignores old days for now and keeps only the latest seven', () => {
    const old = obs([[40, 10], [39, 10], [38, 10], [20, 1], [19, 1], [18, 1]]);
    const recent = obs([[9, 9], [8, 9], [7, 2], [6, 2], [5, 2], [4, 2], [3, 2], [2, 2], [1, 2]]);
    const r = goalReport('reminders', [...recent, ...old], today);
    expect(r.baseline).toEqual({ kind: 'middle', value: 10, count: 3 });
    expect(r.current).toEqual({ kind: 'middle', value: 2, count: 7 });
    expect(r.recordedDays).toBe(9);
  });

  it('reports yes/no measures as days, not an average', () => {
    const r = goalReport('comfortableEnding', obs([[13, 0], [12, 1], [11, 0], [4, 1], [3, 1], [2, 0], [1, 1], [0, 1]]), today);
    expect(r.baseline).toEqual({ kind: 'days', yes: 1, count: 3 });
    expect(r.current).toEqual({ kind: 'days', yes: 4, count: 5 });
  });

  it('a gap is a gap: recorded days count only real observations in the window', () => {
    const r = goalReport('initiationMinutes', obs([[13, 5], [0, 5], [-1, 5]]), today);
    expect(r.recordedDays).toBe(2);
  });
});
