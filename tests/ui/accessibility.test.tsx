import { describe, expect, it } from 'vitest';
import axe from 'axe-core';
import { renderAt, withCoins } from '../render';

// Automated checks catch only part of accessibility; manual testing with screen readers is still needed.
// Colour contrast cannot be computed in jsdom, so it is checked by hand against the theme colours.
const routes = ['/', '/child', '/child/adventure', '/child/routines', '/child/feelings', '/child/treasure', '/child/done', '/parent', '/signin', '/settings', '/privacy', '/missing'];

describe('accessibility', () => {
  it.each(routes)('%s has no automatically detectable violations', async (path) => {
    const { container } = renderAt(path, withCoins(12));
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.passes.length, 'axe ran no checks').toBeGreaterThan(10);
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
