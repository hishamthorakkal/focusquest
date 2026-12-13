// The shape of a content version's body. Must match private.valid_content() in
// supabase/migrations (latest in 20261213180000_academy_and_offline_practice.sql): a database test feeds both the
// same samples and expects the same verdicts.

export const contentKinds = ['mission', 'demonstration', 'routine', 'lesson', 'offline'] as const;
export type ContentKind = (typeof contentKinds)[number];

export const ageBands = ['5-6', '7-8', '9-10'] as const;
export type AgeBand = (typeof ageBands)[number];

export const reviewStages = ['clinical', 'safety', 'language', 'accessibility'] as const;
export type ReviewStage = (typeof reviewStages)[number];

export const interventionIdPattern = /^[A-Z][A-Z0-9_]{2,63}$/;

export interface Bilingual {
  en: string;
  ml: string;
}

export interface ContentBody {
  title: Bilingual;
  steps: Bilingual[];
  ageBands: AgeBand[];
  // Missions and offline practice.
  coins?: number;
  // Parent lessons: the programme week (plan section 12) and that week's practice task.
  week?: number;
  practice?: Bilingual;
}

// Which part of the body is wrong, as a code the review screen translates.
export type ContentProblem = 'notObject' | 'unknownField' | 'title' | 'steps' | 'ageBands' | 'coins' | 'week' | 'practice';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const bilingual = (v: unknown, maxLength: number) =>
  isObject(v) &&
  Object.keys(v).sort().join(',') === 'en,ml' &&
  [v.en, v.ml].every((s) => typeof s === 'string' && s.trim().length >= 1 && [...s.trim()].length <= maxLength);

export function contentProblems(kind: ContentKind, body: unknown): ContentProblem[] {
  if (!isObject(body)) return ['notObject'];
  const problems: ContentProblem[] = [];
  const allowed =
    kind === 'mission' || kind === 'offline'
      ? ['title', 'steps', 'ageBands', 'coins']
      : kind === 'lesson'
        ? ['title', 'steps', 'ageBands', 'week', 'practice']
        : ['title', 'steps', 'ageBands'];
  if (Object.keys(body).some((k) => !allowed.includes(k))) problems.push('unknownField');
  if (!bilingual(body.title, 80)) problems.push('title');
  const steps = body.steps;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 8 || !steps.every((s) => bilingual(s, 200))) {
    problems.push('steps');
  }
  const bands = body.ageBands;
  if (!Array.isArray(bands) || bands.length === 0 || !bands.every((b) => (ageBands as readonly unknown[]).includes(b))) {
    problems.push('ageBands');
  }
  if (kind === 'mission' || kind === 'offline') {
    const coins = body.coins;
    if (typeof coins !== 'number' || !Number.isInteger(coins) || coins < 0 || coins > 50) problems.push('coins');
  }
  if (kind === 'lesson') {
    const week = body.week;
    if (typeof week !== 'number' || !Number.isInteger(week) || week < 1 || week > 12) problems.push('week');
    if (!bilingual(body.practice, 300)) problems.push('practice');
  }
  return problems;
}
