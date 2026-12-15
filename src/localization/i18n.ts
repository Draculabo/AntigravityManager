import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import vi from './vi';
import tr from './tr';
import en from './en';
import zhCn from './zh-CN';
import ru from './ru';
import fr from './fr';
import ptBr from './pt-BR';
import ja from './ja';
import { mergeLocaleCatalog } from './locale-catalog';

import { DESKTOP_LANGUAGES, matchDesktopLanguage } from '@/modules/app-shell/desktop-appearance';
import { LOCAL_STORAGE_KEYS } from '@/shared/constants';

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    detection: {
      order: ['localStorage'],
      caches: [],
      lookupLocalStorage: LOCAL_STORAGE_KEYS.LANGUAGE,
      convertDetectedLanguage: (code) => matchDesktopLanguage(code) ?? code,
    },
    supportedLngs: [...DESKTOP_LANGUAGES],
    load: 'currentOnly',
    resources: {
      en: {
        translation: en,
      },
      vi: {
        translation: mergeLocaleCatalog(en, vi),
      },
      tr: {
        translation: mergeLocaleCatalog(en, tr),
      },
      'zh-CN': {
        translation: mergeLocaleCatalog(en, zhCn),
      },
      ru: {
        translation: mergeLocaleCatalog(en, ru),
      },
      fr: {
        translation: mergeLocaleCatalog(en, fr),
      },
      'pt-BR': {
        translation: mergeLocaleCatalog(en, ptBr),
      },
      ja: {
        translation: mergeLocaleCatalog(en, ja),
      },
    },
  });
