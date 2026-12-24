import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { summarizeAccountPool } from '@/modules/cloud-account/utils/account-pool-summary';
import { useCloudAccountListView } from '@/modules/cloud-account/hooks/useCloudAccountListView';
import type { OrganizedCloudAccountView } from '@/modules/cloud-account/cloud-account-organization.schema';

function account(
  id: string,
  overrides: Partial<OrganizedCloudAccountView> = {},
): OrganizedCloudAccountView {
  return {
    id,
    email: `${id}@example.test`,
    provider: 'google',
    proxy_configured: false,
    status: 'active',
    created_at: 1,
    last_used: 1,
    ...overrides,
  };
}

const accounts = [
  account('team-verified', {
    quota: { models: {}, subscription_tier: 'pro' },
    status: 'expired',
    proxy_enabled: false,
  }),
  account('team-free', {
    quota: { models: {}, subscription_tier: 'free' },
    status: 'expired',
  }),
  account('personal-verified', {
    quota: { models: {}, subscription_tier: 'pro' },
    status: 'expired',
  }),
  account('team-disabled', {
    quota: { models: {}, subscription_tier: 'pro' },
    proxy_enabled: false,
  }),
  account('team-limited', { status: 'rate_limited' }),
  account('team-ready'),
  account('team-service-disabled', { status_reason: 'service_disabled' }),
];

describe('account list email and health filters', () => {
  it('counts the same searchable accounts as each health shortcut without counting limited accounts as healthy', () => {
    const { result } = renderHook(() =>
      useCloudAccountListView(accounts, undefined, 'recently-used', {
        email: 'team',
        health: 'enabled-normal',
      }),
    );
    expect(result.current.healthCounts).toEqual({ all: 6, normal: 1, exception: 3 });
    expect(result.current.visibleAccountIds).toEqual(['team-ready']);
  });
  it('separates manual exclusion from confirmed restrictions in both filters and pool totals', () => {
    const records = [
      account('ready'),
      account('manual', { proxy_enabled: false }),
      account('verify', { status_reason: 'validation_required' }),
      account('blocked', { quota: { models: {}, is_forbidden: true } }),
      account('service', { status_reason: 'service_disabled', proxy_enabled: false }),
    ];
    const { result } = renderHook(() =>
      useCloudAccountListView(records, undefined, 'recently-used', {
        email: '',
        health: 'disabled',
      }),
    );
    expect(result.current.visibleAccountIds).toEqual(['manual']);
    const summary = summarizeAccountPool({
      accounts: records,
      sourceAccountCount: records.length,
      modelVisibility: {},
      scope: 'all-normal',
      now: 1000,
    });
    expect(summary.states).toEqual({
      'enabled-normal': 1,
      disabled: 1,
      exception: 3,
      unknown: 0,
    });
  });

  it('searches the local alias without changing account identity or widening health filters', () => {
    const records = [
      account('a', { organization: { alias: 'Café', group: null, tags: ['Work', 'Backup'] } }),
      account('b', { name: 'Café', proxy_enabled: false }),
    ];
    const { result } = renderHook(() =>
      useCloudAccountListView(records, undefined, 'recently-used', {
        email: ' CAFE\u0301 ',
        health: 'enabled-normal',
      }),
    );
    expect(result.current.visibleAccountIds).toEqual(['a']);
    expect(result.current.sortedAccounts[0].email).toBe('a@example.test');
  });
  it('sorts by the chosen model window, preserving the active account and ordering unknown after zero', () => {
    const model = 'gemini-3.8-flash-high';
    function withQuota(id: string, short: number, weekly: number, active = false) {
      return account(id, {
        is_active: active,
        quota: {
          models: { [model]: { percentage: short * 100, resetTime: '' } },
          quota_groups: [
            {
              display_name: 'Flash',
              model_ids: [model],
              buckets: [
                { bucket_id: '5h', window: '5h', remaining_fraction: short, reset_time: '' },
                {
                  bucket_id: 'weekly',
                  window: 'weekly',
                  remaining_fraction: weekly,
                  reset_time: '',
                },
              ],
            },
          ],
        },
      });
    }
    const records = [
      account('unknown'),
      withQuota('a', 0.9, 0.1),
      withQuota('b', 0.1, 0.9),
      withQuota('zero', 0, 0),
      withQuota('current', 0, 0, true),
    ];
    const { result, rerender } = renderHook(
      (window: '5h' | 'weekly' | 'both') =>
        useCloudAccountListView(
          records,
          undefined,
          { model },
          { email: '', health: 'all' },
          window,
        ),
      { initialProps: '5h' as '5h' | 'weekly' | 'both' },
    );
    expect(result.current.visibleAccountIds).toEqual(['current', 'a', 'b', 'zero', 'unknown']);
    rerender('weekly');
    expect(result.current.visibleAccountIds).toEqual(['current', 'b', 'a', 'zero', 'unknown']);
    rerender('both');
    expect(result.current.visibleAccountIds).toEqual(['current', 'a', 'b', 'zero', 'unknown']);
  });
  it('combines normalized group and tag names with email and health', () => {
    const organized = [
      account('team-one', { organization: { group: 'Work', tags: ['Primary'] } }),
      account('team-two', { organization: { group: 'work', tags: ['Backup'] } }),
      account('team-expired', {
        status: 'expired',
        organization: { group: 'WORK', tags: ['Primary'] },
      }),
      account('unrelated', { organization: { group: 'Work', tags: ['Primary'] } }),
    ];
    const { result } = renderHook(() =>
      useCloudAccountListView(organized, undefined, 'recently-used', {
        email: 'team',
        health: 'enabled-normal',
        group: 'work',
        tag: 'primary',
      }),
    );
    expect(result.current.visibleAccountIds).toEqual(['team-one']);
  });
  it('intersects email, plan and health for selection and keeps confirmed issues distinct', () => {
    const config = { account_tier_filter: ['pro'], model_visibility: {} };
    const { result } = renderHook(() =>
      useCloudAccountListView(accounts, config, 'recently-used', {
        email: '  TEAM- ',
        health: 'exception',
      }),
    );

    expect(result.current.visibleAccountIds).toEqual(['team-verified']);
    expect(result.current.sortedAccounts.map(({ email }) => email)).toEqual([
      'team-verified@example.test',
    ]);
  });

  it('distinguishes rate limiting from confirmed account issues', () => {
    const { result } = renderHook(() =>
      useCloudAccountListView(accounts, undefined, 'recently-used', {
        email: '',
        health: 'rate-limited',
      }),
    );

    expect(result.current.visibleAccountIds).toEqual(['team-limited']);
  });

  it('excludes rate limiting and service disablement from healthy results', () => {
    const { result } = renderHook(() =>
      useCloudAccountListView(accounts, undefined, 'recently-used', {
        email: '',
        health: 'enabled-normal',
      }),
    );

    expect(result.current.visibleAccountIds).toEqual(['team-ready']);
  });
});
