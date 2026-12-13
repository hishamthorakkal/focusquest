import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SettingsProvider } from '../src/app/settings';
import { AppRoutes } from '../src/app/App';
import { RewardsProvider } from '../src/features/rewards/RewardsProvider';
import { initialRewardsState, type RewardsState } from '../src/engine/rewards';
import { AuthProvider } from '../src/features/auth/AuthProvider';
import { SyncProvider } from '../src/features/sync/SyncProvider';
import type { KeyValueStore } from '../src/features/sync/localStore';
import type { SupabaseClient } from '@supabase/supabase-js';

export function renderAt(
  path: string,
  rewards: RewardsState = initialRewardsState,
  authClient: SupabaseClient | null = null,
  store?: KeyValueStore,
) {
  return render(
    <SettingsProvider>
      <AuthProvider client={authClient}>
        <SyncProvider store={store}>
          <RewardsProvider initial={rewards}>
            <MemoryRouter initialEntries={[path]}>
              <AppRoutes />
            </MemoryRouter>
          </RewardsProvider>
        </SyncProvider>
      </AuthProvider>
    </SettingsProvider>,
  );
}

export const withCoins = (coins: number): RewardsState => ({
  ...initialRewardsState,
  ledger: [{ key: 'test:seed', amount: coins, reason: 'test' }],
});
