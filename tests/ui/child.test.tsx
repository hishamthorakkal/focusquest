import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderAt } from '../render';

describe('child home', () => {
  it('offers the three primary actions and consistent navigation', () => {
    renderAt('/child');
    for (const name of ["Today's Adventure", 'My Routines', 'How I Feel', 'Home', 'Finish for today']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
  });
});

describe('mission', () => {
  it('offers skip and a break on every step, and skipping still reaches the same ending', async () => {
    const user = userEvent.setup();
    renderAt('/child/adventure');
    for (let step = 1; step <= 4; step++) {
      expect(screen.getByText(`Step ${step} of 4`)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Take a break' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: step % 2 ? 'Skip this step' : 'Done' }));
    }
    expect(screen.getByRole('heading', { name: 'You gave it a go!' })).toBeInTheDocument();
  });

  it('returns from a break to the same step', async () => {
    const user = userEvent.setup();
    renderAt('/child/adventure');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Take a break' }));
    expect(screen.getByRole('heading', { name: 'Break time' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: "I'm ready" }));
    expect(screen.getByText('Step 2 of 4')).toBeInTheDocument();
  });
});

describe('routine', () => {
  it('confirms when every step is ticked and lets steps be unticked', async () => {
    const user = userEvent.setup();
    renderAt('/child/routines');
    const boxes = screen.getAllByRole('checkbox');
    for (const box of boxes) await user.click(box);
    expect(screen.getByText('All done! Nice work getting ready.')).toBeInTheDocument();
    await user.click(boxes[0]!);
    expect(boxes[0]).not.toBeChecked();
    expect(screen.queryByText('All done! Nice work getting ready.')).not.toBeInTheDocument();
  });
});

describe('feelings', () => {
  it.each(['Happy', 'Cross', 'Worried'])('accepts "%s" the same way and offers optional help', async (feeling) => {
    const user = userEvent.setup();
    renderAt('/child/feelings');
    await user.click(screen.getByRole('button', { name: new RegExp(feeling) }));
    expect(screen.getByRole('heading', { name: 'What would help?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Nothing right now' }));
    expect(screen.getByRole('heading', { name: /All feelings are okay/ })).toBeInTheDocument();
  });
});
