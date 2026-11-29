import { expect, it } from 'vitest';
import { resolveUsagePrices } from '@/modules/proxy-gateway/audit/audit-usage-default-prices';

function rate(model: string, asOf: number) {
  const value = resolveUsagePrices([], asOf).find((item) => item.model === model);
  expect(value).toBeDefined();
  return value;
}

it('keeps the built-in model aliases aligned with the official standard rates', () => {
  const current = Date.UTC(2026, 10, 28);

  expect(rate('gemini-3-flash', current)).toMatchObject({
    inputPerMillion: 0.5,
    outputPerMillion: 3,
    cachedPerMillion: 0.05,
  });
  expect(rate('gemini-3-flash-preview', current)).toMatchObject({
    inputPerMillion: 0.5,
    outputPerMillion: 3,
    cachedPerMillion: 0.05,
  });
  expect(rate('gemini-3.5-flash', current)).toMatchObject({
    inputPerMillion: 1.5,
    outputPerMillion: 9,
    cachedPerMillion: 0.15,
  });
  expect(rate('gemini-3.1-pro', current)).toMatchObject({
    inputPerMillion: 2,
    outputPerMillion: 12,
    cachedPerMillion: 0.2,
  });
});

it('applies scheduled standard-rate changes at the UTC boundary', () => {
  expect(rate('gemini-3.8-flash', Date.UTC(2026, 11, 31))).toMatchObject({
    inputPerMillion: 0.75,
    outputPerMillion: 3.75,
    cachedPerMillion: 0.075,
  });
  expect(rate('gemini-3.8-flash', Date.UTC(2027, 0, 1))).toMatchObject({
    inputPerMillion: 1.5,
    outputPerMillion: 7.5,
    cachedPerMillion: 0.15,
  });
});
