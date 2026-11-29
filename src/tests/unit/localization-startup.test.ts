import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it.each([
  { cachedLanguage: null, expectedLabel: 'Language' },
  { cachedLanguage: 'zh-CN', expectedLabel: '语言' },
])(
  'starts with $expectedLabel when the system language is Chinese',
  async ({ cachedLanguage, expectedLabel }) => {
    vi.resetModules();
    vi.stubGlobal('navigator', { language: 'zh-CN', languages: ['zh-CN'] });
    if (cachedLanguage) {
      localStorage.setItem('lang', cachedLanguage);
    }

    await import('@/localization/i18n');
    const { default: i18n } = await import('i18next');

    expect(i18n.t('settings.language.title')).toBe(expectedLabel);
  },
);
