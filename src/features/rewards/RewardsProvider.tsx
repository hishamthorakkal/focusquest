import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import * as rewards from '../../engine/rewards';
import type { EarnEvent, RewardsState } from '../../engine/rewards';

// Demo: rewards live in memory and reset on reload. Real balances will be stored on the server (plan 15.2),
// never in localStorage, which holds device preferences only.

function newId() {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

export function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface RewardsContextValue {
  state: RewardsState;
  coins: number;
  earn: (event: EarnEvent) => void;
  awardFromParent: (reason: rewards.ParentAwardReason) => void;
  buy: (itemId: string) => void;
  wear: (itemId: string | null) => void;
  request: (menuItemId: string) => void;
  resolve: (requestId: string, outcome: 'given' | 'declined') => void;
  addMenuItem: (label: string, cost: number) => boolean;
  removeMenuItem: (id: string) => void;
}

const RewardsContext = createContext<RewardsContextValue | null>(null);

export function RewardsProvider({ children, initial = rewards.initialRewardsState }: { children: ReactNode; initial?: RewardsState }) {
  const [state, setState] = useState(initial);

  const value = useMemo<RewardsContextValue>(
    () => ({
      state,
      coins: rewards.balance(state),
      earn: (event) => setState((s) => rewards.earn(s, event)),
      awardFromParent: (reason) => setState((s) => rewards.earn(s, { kind: 'parentAward', key: `parent:${newId()}`, reason })),
      buy: (itemId) => setState((s) => rewards.buyItem(s, itemId)),
      wear: (itemId) => setState((s) => rewards.wearItem(s, itemId)),
      request: (menuItemId) => setState((s) => rewards.requestReward(s, menuItemId, newId())),
      resolve: (requestId, outcome) => setState((s) => rewards.resolveRequest(s, requestId, outcome)),
      addMenuItem: (label, cost) => {
        const next = rewards.addMenuItem(state, newId(), label, cost);
        if (next === state) return false;
        setState(next);
        return true;
      },
      removeMenuItem: (id) => setState((s) => rewards.removeMenuItem(s, id)),
    }),
    [state],
  );
  return <RewardsContext.Provider value={value}>{children}</RewardsContext.Provider>;
}

export function useRewards() {
  const value = useContext(RewardsContext);
  if (!value) throw new Error('useRewards must be used inside RewardsProvider');
  return value;
}
