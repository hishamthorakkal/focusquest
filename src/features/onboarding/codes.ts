// What a parent can share about their child during onboarding (plan section 8). Coded choices only,
// all optional. They must match the check constraints in
// supabase/migrations/20261213150000_feelings_and_support_profiles.sql; a database test checks.
export const supportProfileOptions = {
  interests: ['robots', 'animals', 'drawing', 'building', 'nature', 'cars', 'music', 'stories', 'sports', 'space'],
  strengths: ['curious', 'creative', 'kind', 'energetic', 'funny', 'helpful', 'determined', 'goodMemory'],
  difficulties: [
    'startingTasks',
    'stayingFocused',
    'finishingTasks',
    'transitions',
    'mornings',
    'bedtime',
    'homework',
    'bigFeelings',
    'waitingTurns',
    'screenEndings',
  ],
  supports: ['visualSchedule', 'timers', 'checklists', 'rewardChart', 'schoolSupport', 'professionalSupport'],
} as const;

export type SupportGroup = keyof typeof supportProfileOptions;
export type SupportProfile = Record<SupportGroup, string[]>;
export const supportGroups = Object.keys(supportProfileOptions) as SupportGroup[];
export const emptySupportProfile = (): SupportProfile => ({ interests: [], strengths: [], difficulties: [], supports: [] });
