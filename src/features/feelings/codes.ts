// The coded values a feelings check-in can hold. They must match the check constraints in
// supabase/migrations/20261213150000_feelings_and_support_profiles.sql; a database test checks.
export const feelingOptions = [
  { id: 'happy', icon: '😊' },
  { id: 'calm', icon: '😌' },
  { id: 'worried', icon: '😟' },
  { id: 'cross', icon: '😠' },
  { id: 'tired', icon: '🥱' },
  { id: 'notSure', icon: '🤔' },
] as const;

export const helpOptions = ['adult', 'quiet', 'move', 'nothing'] as const;

export type FeelingCode = (typeof feelingOptions)[number]['id'];
export type HelpChoice = (typeof helpOptions)[number];
