import { metrics, type MetricCode } from '../progress/metrics';
import type { GoalReport, Summary } from '../progress/report';

// Deterministic adaptation rules (plan section 9) and safety rules (plan section 14).
//
// Every rule has a fixed id, so a reviewer can approve, change or withdraw it by name, and a
// suggestion can say which rule produced it. The thresholds are placeholder product defaults: they
// need the child psychologist's review before G3, like the coin values.
//
// Rules only suggest. They never change a plan, never diagnose, never predict recovery and never
// advise stopping medication or existing therapy. Safety suggestions always come first.

export interface Signals {
  feelings7: { checkins: number; worried: number; cross: number; tired: number; distressDays: number; askedForAdult: number };
  activity14: {
    planned: number;
    completed: number;
    paused: number;
    skipped: number;
    digitalCompleted: number;
    offlinePlanned: number;
    offlineConfirmed: number;
  };
  routineDays7: number;
  pausedUntil: string | null;
  today: string;
}

export interface GoalInput {
  id: string;
  metric: MetricCode;
  report: GoalReport;
  observations: number;
}

export type SuggestionCode =
  | 'pauseAndReview'
  | 'offerRest'
  | 'makeTimeToTalk'
  | 'simplify'
  | 'maintainOrStepUp'
  | 'prioritiseRealWorld'
  | 'visualCues'
  | 'reducePrompts'
  | 'reviewStrategy';

export interface Suggestion {
  rule: string;
  code: SuggestionCode;
  safety: boolean;
  // For goal-based suggestions, the goal's measure, so the screen can name it.
  metric?: MetricCode;
}

export const thresholds = {
  distressDays: 3,
  tiredCheckins: 3,
  askedForAdult: 3,
  breaks: 4,
  minPlanned: 5,
  difficultCompletion: 0.4,
  comfortableCompletion: 0.8,
  skipped: 3,
  digitalSuccess: 5,
  reminders: 3,
  reviewAfterObservations: 10,
};

// Compares now with the start in the direction the family hopes for. Missing data → no comparison.
export function direction(metric: MetricCode, report: GoalReport): 'better' | 'same' | 'worse' | null {
  if (!report.baseline || !report.current) return null;
  const value = (s: Summary) => (s.kind === 'days' ? s.yes / s.count : s.value);
  const start = value(report.baseline);
  const now = value(report.current);
  if (now === start) return 'same';
  const higherIsBetter = metrics[metric].hoped === 'higher';
  return now > start === higherIsBetter ? 'better' : 'worse';
}

export function suggestions(signals: Signals, goals: GoalInput[]): Suggestion[] {
  const out: Suggestion[] = [];
  const { feelings7: f, activity14: a } = signals;
  const distressed = f.distressDays >= thresholds.distressDays;

  // --- Safety (plan 14) ---
  // SR_DISTRESS_001: worried or cross on several days this week → pause new demands and review.
  if (distressed && !signals.pausedUntil) out.push({ rule: 'SR_DISTRESS_001', code: 'pauseAndReview', safety: true });
  // SR_FATIGUE_001: often tired, or many breaks → reduce demands or offer rest (plan 9: fatigue).
  if (f.tired >= thresholds.tiredCheckins || (a.paused >= thresholds.breaks && a.paused > a.completed)) {
    out.push({ rule: 'SR_FATIGUE_001', code: 'offerRest', safety: true });
  }
  // SR_HELP_001: the child keeps asking for a grown-up → make unhurried time to talk.
  if (f.askedForAdult >= thresholds.askedForAdult) out.push({ rule: 'SR_HELP_001', code: 'makeTimeToTalk', safety: true });

  // --- Adaptation (plan 9) --- Nothing about increasing demands while the child is distressed or paused.
  const calm = !distressed && !signals.pausedUntil;
  if (a.planned >= thresholds.minPlanned) {
    const rate = a.completed / a.planned;
    // AR_DIFFICULTY_001: repeated difficulty → simplify and look for barriers.
    if (rate < thresholds.difficultCompletion || a.skipped >= thresholds.skipped) {
      out.push({ rule: 'AR_DIFFICULTY_001', code: 'simplify', safety: false });
    } else if (calm && rate >= thresholds.comfortableCompletion) {
      // AR_SUCCESS_001: comfortable success → keep going, or step up gradually.
      out.push({ rule: 'AR_SUCCESS_001', code: 'maintainOrStepUp', safety: false });
    }
  }

  for (const g of goals) {
    const d = direction(g.metric, g.report);
    // AR_OFFLINE_001: plenty of digital success but the everyday measure is not moving → real-world support.
    if (a.digitalCompleted >= thresholds.digitalSuccess && (d === 'same' || d === 'worse')) {
      out.push({ rule: 'AR_OFFLINE_001', code: 'prioritiseRealWorld', safety: false, metric: g.metric });
    }
    // AR_REMINDERS_001: still needing several reminders → introduce visual cues.
    const manyReminders =
      g.metric === 'reminders' && g.report.current?.kind === 'middle' && g.report.current.value >= thresholds.reminders;
    if (manyReminders) out.push({ rule: 'AR_REMINDERS_001', code: 'visualCues', safety: false, metric: g.metric });
    // AR_STABLE_001: better than at the start → reduce prompts that are no longer needed. Not while
    // several reminders are still needed: visual cues come first.
    if (d === 'better' && calm && !manyReminders) out.push({ rule: 'AR_STABLE_001', code: 'reducePrompts', safety: false, metric: g.metric });
    // AR_REVIEW_001: many observations and no improvement → review the strategy; professional guidance.
    if ((d === 'same' || d === 'worse') && g.observations >= thresholds.reviewAfterObservations) {
      out.push({ rule: 'AR_REVIEW_001', code: 'reviewStrategy', safety: false, metric: g.metric });
    }
  }

  // Safety rules are checked first, so they come first. One suggestion per rule and goal.
  const seen = new Set<string>();
  return out.filter((s) => {
    const key = `${s.rule}:${s.metric ?? ''}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}
