import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/en.json';
import ml from '../../src/i18n/ml.json';

function flatten(value: unknown, prefix = ''): Record<string, string> {
  if (typeof value === 'string') return { [prefix]: value };
  return Object.entries(value as Record<string, unknown>).reduce<Record<string, string>>(
    (all, [key, child]) => ({ ...all, ...flatten(child, prefix ? `${prefix}.${key}` : key) }),
    {},
  );
}

const placeholders = (text: string) => [...text.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]).sort();

describe('translations', () => {
  const english = flatten(en);
  const malayalam = flatten(ml);

  it('has a Malayalam string for every English string and no extras', () => {
    expect(Object.keys(malayalam).sort()).toEqual(Object.keys(english).sort());
  });

  it('has no empty strings', () => {
    for (const [key, text] of Object.entries({ ...english, ...malayalam })) {
      expect(text.trim(), key).not.toBe('');
    }
  });

  it('uses the same placeholders in both languages', () => {
    for (const [key, text] of Object.entries(english)) {
      expect(placeholders(malayalam[key] ?? ''), key).toEqual(placeholders(text));
    }
  });
});
