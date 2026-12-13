import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import ml from './ml.json';

// The Malayalam strings are a draft and need language review (plan section 17) before any family sees them.
export const languages = { en: 'English', ml: 'മലയാളം' } as const;
export type Language = keyof typeof languages;

export function initI18n(language: Language) {
  if (i18n.isInitialized) {
    void i18n.changeLanguage(language);
    return i18n;
  }
  void i18n.use(initReactI18next).init({
    resources: { en: { translation: en }, ml: { translation: ml } },
    lng: language,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    initAsync: false,
  });
  return i18n;
}
