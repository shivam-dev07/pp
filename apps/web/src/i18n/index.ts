import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';

import en from './locales/en.json';
import hi from './locales/hi.json';

export const SUPPORTED_LOCALES = ['en', 'hi'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

/** English is the fallback: a missing Hindi string must never render a raw key on screen. */
export const resources = {
  en: { translation: en },
  hi: { translation: hi },
} as const;

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LOCALES,
    // 'hi-IN' should resolve to 'hi'.
    load: 'languageOnly',
    interpolation: { escapeValue: false },
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: 'party.locale',
      caches: ['localStorage'],
    },
    returnNull: false,
  });

export default i18n;

export function setLocale(locale: Locale): void {
  void i18n.changeLanguage(locale);
}
