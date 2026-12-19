import { afterEach, describe, expect, it } from 'vitest';
import { ServiceConfigUpdateSchema } from '@/modules/config/service-config.schema';
import { DEFAULT_APP_CONFIG, ProxyConfigSchema } from '@/modules/config/types';
import { GeminiUploadBudget } from '@/server/gateway/modules/gemini/gemini-upload-budget';
import { setServerConfig } from '@/server/server-config';
import { calculateUploadAllowanceMs, MEBIBYTE } from '@/shared/network/upload-budget';

afterEach(() => setServerConfig(DEFAULT_APP_CONFIG.proxy));

it('loads the default for existing profiles and preserves it in partial updates', () => {
  const { min_upload_mbps: _bandwidth, ...legacy } = DEFAULT_APP_CONFIG.proxy;
  expect(ProxyConfigSchema.parse(legacy).min_upload_mbps).toBe(0.8);
  expect(ServiceConfigUpdateSchema.parse({ proxy: { port: 8046 } })).toEqual({
    proxy: { port: 8046 },
  });
  expect(ServiceConfigUpdateSchema.parse({ proxy: { min_upload_mbps: 2 } })).toEqual({
    proxy: { min_upload_mbps: 2 },
  });
});

describe.each([0, -1, 0.09, 1001, Infinity, NaN])('invalid upload bandwidth %s', (value) => {
  it('rejects the value at both configuration boundaries', () => {
    expect(
      ProxyConfigSchema.safeParse({ ...DEFAULT_APP_CONFIG.proxy, min_upload_mbps: value }).success,
    ).toBe(false);
    expect(ServiceConfigUpdateSchema.safeParse({ proxy: { min_upload_mbps: value } }).success).toBe(
      false,
    );
  });
});

it('uses the live configured rate and only extends it for slower observations', () => {
  const budget = new GeminiUploadBudget();
  const bytes = 8 * MEBIBYTE;
  setServerConfig({ ...DEFAULT_APP_CONFIG.proxy, min_upload_mbps: 2 });
  expect(calculateUploadAllowanceMs(bytes, 2)).toBe(47_000);
  expect(budget.allowanceMs(bytes)).toBe(47_000);
  budget.record(bytes, 1_000);
  expect(budget.allowanceMs(bytes)).toBe(47_000);
  const slow = new GeminiUploadBudget();
  slow.record(bytes, 120_000);
  expect(slow.allowanceMs(bytes)).toBe(168_000);
  setServerConfig({ ...DEFAULT_APP_CONFIG.proxy, min_upload_mbps: 0.8 });
  expect(budget.allowanceMs(bytes)).toBe(118_000);
  expect(budget.allowanceMs(3 * MEBIBYTE)).toBe(0);
});
