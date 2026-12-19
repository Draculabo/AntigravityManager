import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  formatTimeRemaining,
  getAccountSortValue,
  parseQuotaResetTime,
} from '@/modules/cloud-account/utils/quota-display';

describe('model quota sorting', () => {
  const resetTime = '2026-09-01T00:00:00Z';
  const key = { model: 'models/GEMINI-3-FLASH' };
  const models = {
    'gemini-3-flash': { percentage: 45, resetTime },
    'models/gemini-3-flash': { percentage: 1, resetTime },
  };

  it('uses the first matching model only for short and combined windows', () => {
    const account = { quota: { models } };
    expect(getAccountSortValue(account, key)).toBe(45);
    expect(getAccountSortValue(account, key, {}, '5h')).toBe(45);
    expect(getAccountSortValue(account, key, {}, 'weekly')).toBe(-1);
  });

  it('takes the lowest matching percentage and keeps unclassified buckets in the combined view', () => {
    const quota_groups = [
      {
        display_name: 'gemini-3-flash',
        buckets: [
          { bucket_id: '5_hour', window: 'short', remaining_fraction: 0.25, reset_time: resetTime },
          { bucket_id: 'long', window: 'weekly', remaining_fraction: 0.75, reset_time: resetTime },
          { bucket_id: 'other', window: 'daily', remaining_fraction: 0, reset_time: resetTime },
        ],
      },
    ];
    const account = { quota: { models, quota_groups } };
    expect(getAccountSortValue(account, key)).toBe(0);
    expect(getAccountSortValue(account, key, {}, '5h')).toBe(25);
    expect(getAccountSortValue(account, key, {}, 'weekly')).toBe(75);
  });
});

describe('quota reset-time formatting', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('interprets up-to-ten-digit numeric values as Unix seconds', () => {
    const target = Date.UTC(2026, 0, 1, 2, 30, 0);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 1, 0, 0, 0)));

    expect(parseQuotaResetTime(String(Math.floor(target / 1000)))?.getTime()).toBe(target);
    expect(formatTimeRemaining(String(Math.floor(target / 1000)))).toBe('2h 30m');
  });

  it('interprets longer numeric values as Unix milliseconds', () => {
    const target = Date.UTC(2026, 0, 2, 1, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 1, 0, 0, 0)));

    expect(parseQuotaResetTime(String(target))?.getTime()).toBe(target);
    expect(formatTimeRemaining(String(target))).toBe('1d 1h');
  });

  it('keeps invalid values unknown instead of producing a malformed date', () => {
    expect(parseQuotaResetTime('not-a-reset-time')).toBeNull();
    expect(formatTimeRemaining('not-a-reset-time')).toBeNull();
  });
});
