import { metrics, type MetricCode } from './metrics';

// Baseline and current values for one goal (plan section 14): "Report baseline versus current values
// with missing data clearly marked. No artificial ADHD recovery percentage."
//
//   baseline: the first 3 observations ever recorded for the goal.
//   current:  the latest observations (up to 7) from the last 14 days, not counting the baseline ones.
//
// Each needs at least 3 observations; with fewer the value is missing, never guessed. A count or
// minutes is summarised by its middle value (median), which a single unusual day moves less than an
// average. A yes/no measure is summarised as "yes on n of m days". There is no percentage change.

export const periodSize = 3;
export const currentMax = 7;
export const windowDays = 14;

export interface ObservationRow {
  observed_on: string; // YYYY-MM-DD
  value: number;
}

export type Summary =
  | { kind: 'middle'; value: number; count: number }
  | { kind: 'days'; yes: number; count: number };

export interface GoalReport {
  baseline: Summary | null;
  current: Summary | null;
  // How many observations exist for each part, so the screen can say how many are still needed.
  baselineCount: number;
  currentCount: number;
  // Days in the last 14 with an observation, to show gaps rather than hide them.
  recordedDays: number;
}

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  // Halves are kept (e.g. 4.5 minutes) rather than rounded, so nothing looks more certain than it is.
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function summarise(metric: MetricCode, rows: ObservationRow[]): Summary | null {
  if (rows.length < periodSize) return null;
  const values = rows.map((r) => r.value);
  return metrics[metric].input === 'yesNo'
    ? { kind: 'days', yes: values.filter((v) => v === 1).length, count: values.length }
    : { kind: 'middle', value: median(values), count: values.length };
}

export function goalReport(metric: MetricCode, observations: ObservationRow[], today: string): GoalReport {
  const sorted = [...observations].sort((a, b) => a.observed_on.localeCompare(b.observed_on));
  const baselineRows = sorted.slice(0, periodSize);
  const end = dayNumber(today);
  const recent = sorted.filter((r) => end - dayNumber(r.observed_on) < windowDays && dayNumber(r.observed_on) <= end);
  const currentRows = sorted
    .slice(periodSize)
    .filter((r) => recent.includes(r))
    .slice(-currentMax);
  return {
    baseline: summarise(metric, baselineRows),
    current: summarise(metric, currentRows),
    baselineCount: baselineRows.length,
    currentCount: currentRows.length,
    recordedDays: new Set(recent.map((r) => r.observed_on)).size,
  };
}
