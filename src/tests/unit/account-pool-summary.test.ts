import { describe, expect, it } from 'vitest';
import { summarizeAccountPool } from '@/modules/cloud-account/utils/account-pool-summary';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';

function account(): CloudAccountView {
  return {
    id: 'cooling-account',
    provider: 'google',
    email: 'cooling@example.com',
    name: 'Cooling account',
    created_at: 1,
    last_used: 1,
    status: 'active',
    proxy_configured: false,
    is_active: false,
    is_active_classic: false,
    is_active_ide: false,
    is_active_agy: false,
    is_active_acp: false,
    quota: {
      subscription_tier: 'pro',
      subscription_status: {
        refresh_status: 'succeeded',
        checked_at: 1,
        observation_status: 'known',
      },
      models: { 'gemini-3-pro': { percentage: 0, resetTime: '2099-01-01T00:00:00Z' } },
      quota_groups: [
        {
          display_name: 'Gemini Models',
          buckets: [
            {
              bucket_id: 'gemini-5h',
              window: '5h',
              remaining_fraction: 0,
              reset_time: '2099-01-01T01:00:00Z',
            },
            {
              bucket_id: 'gemini-weekly',
              window: 'weekly',
              remaining_fraction: 0.4,
              reset_time: '2099-01-07T00:00:00Z',
            },
          ],
        },
      ],
    },
  } as CloudAccountView;
}

describe('account pool quota readiness', () => {
  it.each([0.0005, 0.01, 0.015])(
    'treats a depleted weekly balance of %s as exhausted',
    (fraction) => {
      const sample = account();
      const weekly = sample.quota?.quota_groups?.[0]?.buckets[1];
      if (!weekly) {
        throw new Error('Missing weekly bucket');
      }
      weekly.remaining_fraction = fraction;
      const result = summarizeAccountPool({
        accounts: [sample],
        sourceAccountCount: 1,
        modelVisibility: {},
        scope: 'enabled-normal',
        now: Date.parse('2098-12-31'),
      });
      expect(result.families[0]?.readiness).toEqual({
        exhausted: 1,
        cooling: 0,
        unknown: 0,
        ready: 0,
      });
    },
  );

  it('marks a zero five-hour window with remaining weekly quota as cooling', () => {
    const result = summarizeAccountPool({
      accounts: [account()],
      sourceAccountCount: 1,
      modelVisibility: {},
      scope: 'enabled-normal',
      now: Date.parse('2098-12-31T00:00:00Z'),
    });

    expect(result.families[0]?.readiness).toMatchObject({ cooling: 1, exhausted: 0 });
  });
});

it('omits a model not in the current official catalog from pool totals', () => {
  const sample = account();
  const result = summarizeAccountPool({
    accounts: [
      {
        ...sample,
        quota: {
          ...sample.quota,
          models: { 'gemini-3-pro': { percentage: 80, resetTime: '' } },
          official_model_ids: [],
        },
      },
    ],
    sourceAccountCount: 1,
    modelVisibility: {},
    scope: 'enabled-normal',
    now: Date.parse('2026-12-01'),
  });
  expect(result.families).toEqual([]);
});
