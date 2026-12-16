import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('renders interpolated values without HTML escaping', async () => {
  vi.resetModules();
  localStorage.setItem('lang', 'en');
  await import('@/localization/i18n');
  const { default: i18n } = await import('i18next');

  expect(
    i18n.t('account-evidence.observed-at', {
      time: '12/16/2026, 1:17:38 AM',
    }),
  ).toBe('Last observed: 12/16/2026, 1:17:38 AM');
});
