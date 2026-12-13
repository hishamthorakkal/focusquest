// Synthetic data for the public demo (plan section 24, gate G1). No real child records, and the
// activity wording is placeholder content, not reviewed intervention content.

export const demoChild = { nickname: 'Kiran' };

export const demoMissionSteps = ['watch', 'find', 'open', 'try'] as const;

export const demoRoutineSteps = ['wake', 'wash', 'dress', 'bag'] as const;

export const feelingOptions = [
  { id: 'happy', icon: '😊' },
  { id: 'calm', icon: '😌' },
  { id: 'worried', icon: '😟' },
  { id: 'cross', icon: '😠' },
  { id: 'tired', icon: '🥱' },
  { id: 'notSure', icon: '🤔' },
] as const;

export const helpOptions = ['adult', 'quiet', 'move', 'nothing'] as const;

// Illustrative figures from plan section 14; not expected treatment outcomes.
// A null value means no observations yet and is shown as missing, never as zero.
export type MetricUnit = 'minutes' | 'times' | 'days';
export const demoProgress: { metric: string; unit: MetricUnit; baseline: number | null; current: number | null }[] = [
  { metric: 'latency', unit: 'minutes', baseline: 15, current: 6 },
  { metric: 'reminders', unit: 'times', baseline: 6, current: 2 },
  { metric: 'transitions', unit: 'days', baseline: 2, current: 5 },
  { metric: 'participation', unit: 'days', baseline: null, current: null },
];
