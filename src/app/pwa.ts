import { useSyncExternalStore } from 'react';

// The installable app and its updates, as a small store the screens can watch. main.tsx registers the
// service worker and reports here; tests set the state directly.

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PwaState {
  // A new version has been downloaded and waits for the person to choose to use it.
  updateReady: boolean;
  // The browser offered its own install dialog (Chrome, Edge, Samsung Internet; not Safari or Firefox).
  canInstall: boolean;
  installed: boolean;
}

let state: PwaState = { updateReady: false, canInstall: false, installed: false };
let applyUpdate: (() => void) | null = null;
let installEvent: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

const set = (next: Partial<PwaState>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

export function usePwa() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function offerUpdate(apply: () => void) {
  applyUpdate = apply;
  set({ updateReady: true });
}

export const updateNow = () => applyUpdate?.();

export async function install() {
  if (!installEvent) return;
  const event = installEvent;
  installEvent = null;
  set({ canInstall: false });
  await event.prompt();
  if ((await event.userChoice).outcome === 'accepted') set({ installed: true });
}

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function watchInstall() {
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  set({ installed: !!standalone });
  window.addEventListener('beforeinstallprompt', (e) => {
    // Offered from Settings instead of the browser's own banner, which would interrupt a child.
    e.preventDefault();
    installEvent = e as InstallPromptEvent;
    set({ canInstall: true });
  });
  window.addEventListener('appinstalled', () => set({ installed: true, canInstall: false }));
}

// For tests.
export function resetPwa(next: Partial<PwaState> = {}, apply: (() => void) | null = null) {
  applyUpdate = apply;
  installEvent = null;
  state = { updateReady: false, canInstall: false, installed: false, ...next };
  listeners.forEach((l) => l());
}
