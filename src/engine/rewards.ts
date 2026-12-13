// Coin token economy (plan 13.1). Pure functions over a ledger so the rules can be tested directly.
// The backend will enforce the same rules in SQL (plan 15.2); this module mirrors them on the client.

// Placeholder values pending review by the child psychologist (plan 13.1).
export const coinValues = {
  missionFinished: 3,
  routineCompleted: 3,
  parentAward: 2,
  achievementBonus: 5,
} as const;

export const parentAwardReasons = ['noReminder', 'triedHard', 'askedHelp', 'offlineMission'] as const;
export type ParentAwardReason = (typeof parentAwardReasons)[number];

export const achievementIds = ['firstStepHero', 'readyExplorer', 'offlineAdventurer'] as const;
export type AchievementId = (typeof achievementIds)[number];

export type EarnEvent =
  | { kind: 'missionFinished'; key: string }
  | { kind: 'routineCompleted'; key: string }
  | { kind: 'parentAward'; key: string; reason: ParentAwardReason };

export interface LedgerEntry {
  key: string;
  amount: number;
  reason: string;
  // For achievement bonuses: the key of the event that unlocked them.
  source?: string;
}

export interface AvatarItem {
  id: string;
  icon: string;
  cost: number;
}

// Cosmetic only: worn by the theme guide, never changes activities (plan 13.1).
export const avatarCatalogue: readonly AvatarItem[] = [
  { id: 'cap', icon: '🧢', cost: 5 },
  { id: 'bow', icon: '🎀', cost: 5 },
  { id: 'flower', icon: '🌸', cost: 6 },
  { id: 'glasses', icon: '🕶️', cost: 8 },
  { id: 'topHat', icon: '🎩', cost: 10 },
  { id: 'crown', icon: '👑', cost: 12 },
];

export interface MenuItem {
  id: string;
  // Built-in rewards are translated; rewards a parent adds keep the parent's own wording.
  labelKey?: string;
  label?: string;
  cost: number;
}

export interface RewardRequest {
  id: string;
  menuItemId: string;
  labelKey?: string;
  label?: string;
  cost: number;
  status: 'pending' | 'given' | 'declined';
}

export interface RewardsState {
  ledger: LedgerEntry[];
  achievements: AchievementId[];
  owned: string[];
  equipped: string | null;
  menu: MenuItem[];
  requests: RewardRequest[];
}

export const initialRewardsState: RewardsState = {
  ledger: [],
  achievements: [],
  owned: [],
  equipped: null,
  menu: [
    { id: 'familyGame', labelKey: 'rewards.menu.familyGame', cost: 10 },
    { id: 'dinner', labelKey: 'rewards.menu.dinner', cost: 12 },
    { id: 'craft', labelKey: 'rewards.menu.craft', cost: 15 },
    { id: 'park', labelKey: 'rewards.menu.park', cost: 20 },
  ],
  requests: [],
};

export function balance(state: RewardsState) {
  return state.ledger.reduce((sum, entry) => sum + entry.amount, 0);
}

function hasKey(state: RewardsState, key: string) {
  return state.ledger.some((entry) => entry.key === key);
}

function unlockedBy(event: EarnEvent): AchievementId | null {
  if (event.kind === 'missionFinished') return 'firstStepHero';
  if (event.kind === 'routineCompleted') return 'readyExplorer';
  if (event.reason === 'offlineMission') return 'offlineAdventurer';
  return null;
}

// Earning is idempotent: an event whose key is already in the ledger changes nothing.
export function earn(state: RewardsState, event: EarnEvent): RewardsState {
  if (hasKey(state, event.key)) return state;
  const amount =
    event.kind === 'missionFinished'
      ? coinValues.missionFinished
      : event.kind === 'routineCompleted'
        ? coinValues.routineCompleted
        : coinValues.parentAward;
  const reason = event.kind === 'parentAward' ? `parentAward.${event.reason}` : event.kind;
  let next: RewardsState = { ...state, ledger: [...state.ledger, { key: event.key, amount, reason }] };

  const achievement = unlockedBy(event);
  if (achievement && !next.achievements.includes(achievement)) {
    next = {
      ...next,
      achievements: [...next.achievements, achievement],
      ledger: [
        ...next.ledger,
        { key: `achievement:${achievement}`, amount: coinValues.achievementBonus, reason: 'achievement', source: event.key },
      ],
    };
  }
  return next;
}

// Everything credited because of one event: the event itself and any achievement bonus it unlocked.
export function earnedFor(state: RewardsState, key: string) {
  return state.ledger.filter((entry) => entry.key === key || entry.source === key);
}

export function buyItem(state: RewardsState, itemId: string): RewardsState {
  const item = avatarCatalogue.find((i) => i.id === itemId);
  if (!item || state.owned.includes(itemId) || balance(state) < item.cost) return state;
  return {
    ...state,
    owned: [...state.owned, itemId],
    equipped: itemId,
    ledger: [...state.ledger, { key: `item:${itemId}`, amount: -item.cost, reason: 'avatarItem' }],
  };
}

export function wearItem(state: RewardsState, itemId: string | null): RewardsState {
  if (itemId !== null && !state.owned.includes(itemId)) return state;
  return { ...state, equipped: itemId };
}

// Asking reserves the coins so the balance shown to the child is never more than they can spend.
export function requestReward(state: RewardsState, menuItemId: string, requestId: string): RewardsState {
  const item = state.menu.find((m) => m.id === menuItemId);
  if (!item || balance(state) < item.cost || state.requests.some((r) => r.id === requestId)) return state;
  return {
    ...state,
    requests: [
      ...state.requests,
      { id: requestId, menuItemId, labelKey: item.labelKey, label: item.label, cost: item.cost, status: 'pending' },
    ],
    ledger: [...state.ledger, { key: `request:${requestId}`, amount: -item.cost, reason: 'rewardRequest' }],
  };
}

// Declining returns the reserved coins; giving keeps them spent. A request is resolved only once.
export function resolveRequest(state: RewardsState, requestId: string, outcome: 'given' | 'declined'): RewardsState {
  const request = state.requests.find((r) => r.id === requestId);
  if (!request || request.status !== 'pending') return state;
  const requests = state.requests.map((r) => (r.id === requestId ? { ...r, status: outcome } : r));
  const ledger =
    outcome === 'declined'
      ? [...state.ledger, { key: `refund:${requestId}`, amount: request.cost, reason: 'refund' }]
      : state.ledger;
  return { ...state, requests, ledger };
}

export const menuCostLimits = { min: 1, max: 100 } as const;

export function addMenuItem(state: RewardsState, id: string, label: string, cost: number): RewardsState {
  const trimmed = label.trim();
  if (!trimmed || trimmed.length > 60 || !Number.isInteger(cost)) return state;
  if (cost < menuCostLimits.min || cost > menuCostLimits.max) return state;
  if (state.menu.some((m) => m.id === id)) return state;
  return { ...state, menu: [...state.menu, { id, label: trimmed, cost }] };
}

// Removing a reward does not affect requests already made for it.
export function removeMenuItem(state: RewardsState, id: string): RewardsState {
  return { ...state, menu: state.menu.filter((m) => m.id !== id) };
}
