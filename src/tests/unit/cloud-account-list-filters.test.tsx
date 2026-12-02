import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
