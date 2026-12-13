import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderAt } from '../render';
import { loadSettings } from '../../src/app/settings';

describe('settings', () => {
  it('switches to Malayalam, sets the page language and remembers the choice', async () => {
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(screen.getByRole('button', { name: 'മലയാളം' }));
    expect(await screen.findByRole('heading', { name: 'ക്രമീകരണങ്ങൾ' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('ml');
    expect(loadSettings().language).toBe('ml');
  });

  it('switches the world as a presentation change only', async () => {
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(screen.getByRole('button', { name: /Robo Builders/ }));
    expect(document.documentElement.dataset.theme).toBe('robo');
    expect(loadSettings().theme).toBe('robo');
  });

  it('falls back to defaults when stored settings are corrupt or unknown', () => {
    localStorage.setItem('fq.settings.v1', '{not json');
    expect(loadSettings()).toMatchObject({ language: 'en', theme: 'wild' });
    localStorage.setItem('fq.settings.v1', JSON.stringify({ language: 'xx', theme: 'evil', reduceMotion: 'yes' }));
    expect(loadSettings()).toMatchObject({ language: 'en', theme: 'wild', reduceMotion: false });
  });
});

describe('parent demo', () => {
  it('labels figures as illustrative and shows missing data as missing, not zero', () => {
    renderAt('/parent');
    expect(screen.getByText(/not expected results/)).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /Joining in at school/ });
    expect(within(row).getAllByText('No data yet')).toHaveLength(2);
    expect(within(screen.getByRole('row', { name: /Time to start homework/ })).getByText('15 minutes')).toBeInTheDocument();
  });
});
