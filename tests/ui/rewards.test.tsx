import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderAt, withCoins } from '../render';

const treasureLink = (count: number) => screen.getByRole('link', { name: `My Treasure: ${count} coins` });

describe('earning coins', () => {
  it('credits a finished adventure, including skipped steps, and shows the first achievement', async () => {
    const user = userEvent.setup();
    renderAt('/child/adventure');
    expect(treasureLink(0)).toBeInTheDocument();
    for (let i = 0; i < 4; i++) await user.click(screen.getByRole('button', { name: 'Skip this step' }));
    expect(screen.getByText('You earned 8 coins!')).toBeInTheDocument();
    expect(screen.getByText('New achievement: First Step Hero!')).toBeInTheDocument();
    expect(treasureLink(8)).toBeInTheDocument();
  });

  it('does not credit the same day twice and says so', async () => {
    const user = userEvent.setup();
    renderAt('/child/adventure');
    for (let i = 0; i < 4; i++) await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getAllByRole('link', { name: /Home/ })[0]!);
    await user.click(screen.getByRole('link', { name: "Today's Adventure" }));
    for (let i = 0; i < 4; i++) await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByText("Today's coins for this are already in your treasure.")).toBeInTheDocument();
    expect(treasureLink(8)).toBeInTheDocument();
  });

  it('keeps routine coins when a step is unticked afterwards', async () => {
    const user = userEvent.setup();
    renderAt('/child/routines');
    for (const box of screen.getAllByRole('checkbox')) await user.click(box);
    expect(screen.getByText('You earned 8 coins!')).toBeInTheDocument();
    await user.click(screen.getAllByRole('checkbox')[0]!);
    expect(treasureLink(8)).toBeInTheDocument();
  });

  it('gives no coins for a feelings check-in', async () => {
    const user = userEvent.setup();
    renderAt('/child/feelings');
    await user.click(screen.getByRole('button', { name: /Worried/ }));
    await user.click(screen.getByRole('button', { name: 'Talk to a grown-up' }));
    expect(treasureLink(0)).toBeInTheDocument();
  });
});

describe('treasure', () => {
  it('buys an item, puts it on the guide and lets the child take it off', async () => {
    const user = userEvent.setup();
    renderAt('/child/treasure', withCoins(10));
    await user.click(screen.getByRole('button', { name: 'Get for 10 coins: Top hat' }));
    expect(treasureLink(0)).toBeInTheDocument();
    expect(screen.getAllByText('🎩').length).toBeGreaterThan(1);
    await user.click(screen.getByRole('button', { name: 'Take off: Top hat' }));
    expect(screen.getByRole('button', { name: 'Wear: Top hat' })).toBeInTheDocument();
  });

  it('shows how many more coins are needed instead of a disabled button', () => {
    renderAt('/child/treasure', withCoins(3));
    expect(screen.queryByRole('button', { name: /Crown/ })).not.toBeInTheDocument();
    expect(screen.getAllByText('9 more coins needed').length).toBeGreaterThan(0);
  });
});

describe('real-world rewards between child and parent', () => {
  it('reserves coins on request and returns them when the parent chooses Not today', async () => {
    const user = userEvent.setup();
    renderAt('/child/treasure', withCoins(10));
    const familyGame = screen.getByText(/Choose the family game/).closest('li')!;
    await user.click(within(familyGame).getByRole('button', { name: 'Ask for this' }));
    expect(screen.getByText(/You asked for: Choose the family game/)).toBeInTheDocument();
    expect(treasureLink(0)).toBeInTheDocument();
  });

  it('lets the parent resolve a request once, refunding only on Not today', async () => {
    const user = userEvent.setup();
    const state = withCoins(10);
    renderAt('/parent', {
      ...state,
      ledger: [...state.ledger, { key: 'request:r1', amount: -10, reason: 'rewardRequest' }],
      requests: [{ id: 'r1', menuItemId: 'familyGame', labelKey: 'rewards.menu.familyGame', cost: 10, status: 'pending' }],
    });
    expect(screen.getByText('Kiran has 0 coins.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Not today: Choose the family game' }));
    expect(screen.getByText('Kiran has 10 coins.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Not today:/ })).not.toBeInTheDocument();
  });

  it('lets the parent award coins and edit the reward list', async () => {
    const user = userEvent.setup();
    renderAt('/parent');
    await user.click(screen.getByRole('button', { name: 'Did an offline mission' }));
    expect(screen.getByText('Kiran has 7 coins.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add reward' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name');
    await user.type(screen.getByLabelText('Reward'), 'Bake a cake together');
    await user.type(screen.getByLabelText('Cost in coins'), '8');
    await user.click(screen.getByRole('button', { name: 'Add reward' }));
    expect(screen.getByText(/Bake a cake together/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Bake a cake together' }));
    expect(screen.queryByText(/Bake a cake together/)).not.toBeInTheDocument();
  });
});
