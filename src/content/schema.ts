// The shape of a content version's body. Must match private.valid_content() in
// supabase/migrations/20261213160000_content_plans_and_activity.sql: a database test feeds both the
// same samples and expects the same verdicts.

export const contentKinds = ['mission', 'demonstration', 'routine', 'lesson'] as const;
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
  coins?: number;
}

// Which part of the body is wrong, as a code the review screen translates.
export type ContentProblem = 'notObject' | 'unknownField' | 'title' | 'steps' | 'ageBands' | 'coins';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const bilingual = (v: unknown, maxLength: number) =>
  isObject(v) &&
  Object.keys(v).sort().join(',') === 'en,ml' &&
  [v.en, v.ml].every((s) => typeof s === 'string' && s.trim().length >= 1 && [...s.trim()].length <= maxLength);

export function contentProblems(kind: ContentKind, body: unknown): ContentProblem[] {
  if (!isObject(body)) return ['notObject'];
  const problems: ContentProblem[] = [];
  const allowed = kind === 'mission' ? ['title', 'steps', 'ageBands', 'coins'] : ['title', 'steps', 'ageBands'];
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
  if (kind === 'mission') {
    const coins = body.coins;
    if (typeof coins !== 'number' || !Number.isInteger(coins) || coins < 0 || coins > 50) problems.push('coins');
  }
  return problems;
}
