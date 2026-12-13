import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SettingsProvider } from '../src/app/settings';
import { AppRoutes } from '../src/app/App';
import { RewardsProvider } from '../src/features/rewards/RewardsProvider';
import { initialRewardsState, type RewardsState } from '../src/engine/rewards';

export function renderAt(path: string, rewards: RewardsState = initialRewardsState) {
  return render(
    <SettingsProvider>
      <RewardsProvider initial={rewards}>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </RewardsProvider>
    </SettingsProvider>,
  );
}

export const withCoins = (coins: number): RewardsState => ({
  ...initialRewardsState,
  ledger: [{ key: 'test:seed', amount: coins, reason: 'test' }],
});
