import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { initI18n, languages, type Language } from '../i18n';
import { themes, type ThemeId } from '../themes';

// Device preferences only. Never store child records or anything identifying here (plan 15.3).
export interface Settings {
  language: Language;
  theme: ThemeId;
  reduceMotion: boolean;
  // Larger text everywhere: the whole interface is sized in rem, so this scales it all.
  largeText: boolean;
}

const storageKey = 'fq.settings.v1';

function systemPrefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function loadSettings(): Settings {
  const defaults: Settings = { language: 'en', theme: 'wild', reduceMotion: systemPrefersReducedMotion(), largeText: false };
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (typeof stored !== 'object' || stored === null) return defaults;
    const s = stored as Record<string, unknown>;
    return {
      language: typeof s.language === 'string' && s.language in languages ? (s.language as Language) : defaults.language,
      theme: typeof s.theme === 'string' && s.theme in themes ? (s.theme as ThemeId) : defaults.theme,
      reduceMotion: typeof s.reduceMotion === 'boolean' ? s.reduceMotion : defaults.reduceMotion,
      largeText: typeof s.largeText === 'boolean' ? s.largeText : defaults.largeText,
    };
  } catch {
    return defaults;
  }
}

interface SettingsContextValue {
  settings: Settings;
  update: (change: Partial<Settings>) => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(loadSettings);

  useEffect(() => {
    initI18n(settings.language);
    const root = document.documentElement;
    root.lang = settings.language;
    root.dataset.theme = settings.theme;
    root.classList.toggle('reduce-motion', settings.reduceMotion);
    root.classList.toggle('large-text', settings.largeText);
    try {
      localStorage.setItem(storageKey, JSON.stringify(settings));
    } catch {
      // Storage can be unavailable (private browsing, quota). Preferences then last for this visit only.
    }
  }, [settings]);

  const value = useMemo(
    () => ({ settings, update: (change: Partial<Settings>) => setSettings((s) => ({ ...s, ...change })) }),
    [settings],
  );
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useSettings must be used inside SettingsProvider');
  return value;
}
