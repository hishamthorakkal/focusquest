// The everyday measures a family can follow (plan sections 5 and 14). Must match
// private.metric_range_ok() in supabase/migrations/20261213190000_goals_and_observations.sql:
// a database test checks both agree on every boundary.

export const metricCodes = ['initiationMinutes', 'reminders', 'comfort', 'comfortableEnding', 'screenMinutes'] as const;
export type MetricCode = (typeof metricCodes)[number];

export const goalMoments = ['morning', 'afterSchool', 'homework', 'screenEnd', 'evening', 'bedtime'] as const;
export type GoalMoment = (typeof goalMoments)[number];

export const observationContexts = ['usual', 'tired', 'unwell', 'busyDay', 'visitors', 'newPlace'] as const;
export type ObservationContext = (typeof observationContexts)[number];

export interface MetricInfo {
  min: number;
  max: number;
  // 'number': a count or minutes, summarised by the middle value. 'choice': a few labelled options.
  // 'yesNo': summarised as how many days out of those recorded.
  input: 'number' | 'choice' | 'yesNo';
  // Which way the family hopes it moves; used only for wording, never for a score.
  hoped: 'lower' | 'higher';
  // The moment suggested when a family picks this measure.
  moment: GoalMoment;
}

export const metrics: Record<MetricCode, MetricInfo> = {
  initiationMinutes: { min: 0, max: 120, input: 'number', hoped: 'lower', moment: 'homework' },
  reminders: { min: 0, max: 20, input: 'number', hoped: 'lower', moment: 'homework' },
  comfort: { min: 1, max: 3, input: 'choice', hoped: 'higher', moment: 'homework' },
  comfortableEnding: { min: 0, max: 1, input: 'yesNo', hoped: 'higher', moment: 'screenEnd' },
  screenMinutes: { min: 0, max: 600, input: 'number', hoped: 'lower', moment: 'screenEnd' },
};

export const inRange = (metric: MetricCode, value: number) =>
  Number.isInteger(value) && value >= metrics[metric].min && value <= metrics[metric].max;

export const maxActiveGoals = 2;
