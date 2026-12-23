import { describe, expect, it } from 'vitest';
import type { CloudAccount } from '@/modules/cloud-account/types';
import {
  CloudAccountViewSchema,
  projectCloudAccountView,
} from '@/modules/cloud-account/services/cloud-account-view';
import { observeSubscription } from '@/modules/cloud-account/utils/subscription-tier';

describe('cloud account renderer view', () => {
  it.each([
    ['https://evil.example/appeal', false],
    ['https://forms.gle.example.org/appeal', false],
    ['http://forms.gle/appeal', false],
    ['https://forms.gle/appeal', true],
    ['https://docs.google.com/forms/appeal', true],
  ] as const)('projects the appeal action only for trusted destinations (%s)', (url, trusted) => {
    const account: CloudAccount = {
      id: '11111111-1111-4111-8111-111111111111',
      provider: 'google',
      email: 'example@example.com',
      token: {
        access_token: 'test',
        refresh_token: 'test',
        expires_in: 3600,
        expiry_timestamp: 1000,
        token_type: 'Bearer',
      },
      created_at: 1,
      last_used: 1,
      health: {
        service_disabled: {
          status: 'disabled',
          reason: 'TOS_VIOLATION',
          detected_at_ms: 1,
          appeal_url: url,
        },
      },
    };
    const view = projectCloudAccountView(account);
    expect(view.health?.service_disabled?.appeal_url).toBe(trusted ? url : undefined);
    expect(view.health?.service_disabled?.has_appeal_link).toBe(trusted);
  });
  it('projects a confirmed restriction ahead of validation without discarding either signal', () => {
    const account: CloudAccount = {
      id: '11111111-1111-4111-8111-111111111111',
      provider: 'google',
      email: 'fixture@example.test',
      token: {
        access_token: 'fixture',
        refresh_token: 'fixture',
        expires_in: 3600,
        expiry_timestamp: 1000,
        token_type: 'Bearer',
      },
      created_at: 1,
      last_used: 1,
      status: 'expired',
      status_reason: 'VALIDATION_REQUIRED',
      health: {
        service_disabled: { status: 'disabled', reason: 'TOS_VIOLATION', detected_at_ms: 1 },
        validation: {
          status: 'requires_action',
          reason: 'VALIDATION_REQUIRED',
          detected_at_ms: 1,
          next_probe_at_ms: 1000,
        },
      },
    };
    const view = projectCloudAccountView(account);
    expect(view.status_reason).toBe('service_disabled');
    expect(view.health).toMatchObject({
      service_disabled: { reason: 'TOS_VIOLATION' },
      validation: { reason: 'VALIDATION_REQUIRED' },
    });
    expect(
      projectCloudAccountView({ ...account, health: { validation: account.health?.validation } })
        .status_reason,
    ).toBe('validation_required');
  });
  it('does not project a generic forbidden response as a ToS disability', () => {
    const account: CloudAccount = {
      id: '11111111-1111-4111-8111-111111111111',
      provider: 'google',
      email: 'example@example.com',
      token: {
        access_token: 'test',
        refresh_token: 'test',
        expires_in: 3600,
        expiry_timestamp: 1000,
        token_type: 'Bearer',
      },
      created_at: 1,
      last_used: 1,
      status: 'expired',
      status_reason: 'FORBIDDEN',
    };
    expect(projectCloudAccountView(account).status_reason).not.toBe('service_disabled');
    expect(
      projectCloudAccountView({ ...account, status_reason: 'TOS_VIOLATION' }).status_reason,
    ).toBe('service_disabled');
  });
  it('keeps account-card fields while excluding credentials and device state', () => {
    const account: CloudAccount & { future_secret: string } = {
      id: '11111111-1111-4111-8111-111111111111',
      provider: 'google',
      email: 'example@example.com',
      name: 'Example',
      avatar_url: 'https://example.com/avatar.png',
      token: {
        access_token: 'secret-access',
        refresh_token: 'secret-refresh',
        id_token: 'secret-id-token',
        expires_in: 3600,
        expiry_timestamp: 1000,
        token_type: 'Bearer',
      },
      quota: {
        models: {
          gemini: {
            percentage: 50,
            resetTime: 'later',
            display_name: 'Gemini',
            supports_images: true,
            max_tokens: 1024,
          },
        },
        model_forwarding_rules: { gemini: 'private-routing-target' },
        is_forbidden: true,
        isForbidden: true,
        subscription_tier: 'pro',
        subscription: observeSubscription({ paidTier: { id: 'g1-pro-tier' } }, 100),
        official_model_ids: ['gemini-3-pro'],
        ai_credits: { credits: 12.5, expiryDate: 'tomorrow', minimumForOverage: 20 },
        quota_groups: [
          {
            display_name: 'Weekly',
            description: 'Weekly quota',
            buckets: [
              {
                bucket_id: 'weekly-model',
                window: 'weekly',
                remaining_fraction: 0.5,
                observed_at: 200,
                reset_time: 'tomorrow',
                display_name: 'Model',
                description: 'Model quota',
              },
            ],
          },
        ],
      },
      health: {
        validation: {
          status: 'requires_action',
          reason: 'VALIDATION_REQUIRED',
          detected_at_ms: 1,
          next_probe_at_ms: 2,
          verification_url: 'https://example.com/verify?code=secret-validation',
          description: 'secret-description',
        },
        oauth: { refresh_blocked: true, invalid_grant_count: 3 },
      },
      device_profile: {
        machineId: 'secret-machine',
        macMachineId: 'secret-mac',
        devDeviceId: 'secret-device',
        sqmId: 'secret-sqm',
      },
      device_history: [],
      proxy_url: 'http://secret-user:secret-password@127.0.0.1:7890',
      created_at: 1,
      last_used: 2,
      status: 'rate_limited',
      status_reason: 'rate limit: secret-provider-detail',
      is_active: true,
      is_active_ide: true,
      future_secret: 'secret-future',
    };

    const view = projectCloudAccountView(account);
    expect(view).toEqual({
      id: account.id,
      provider: 'google',
      email: 'example@example.com',
      name: 'Example',
      avatar_url: 'https://example.com/avatar.png',
      quota: {
        models: {
          gemini: { percentage: 50, resetTime: 'later', display_name: 'Gemini' },
        },
        subscription_tier: 'pro',
        is_forbidden: true,
        subscription_status: {
          refresh_status: 'succeeded',
          checked_at: 100,
          observation_status: 'known',
          source: 'paid-tier-id',
          observed_at: 100,
        },
        official_model_ids: ['gemini-3-pro'],
        ai_credits: { credits: 12.5, expiryDate: 'tomorrow', minimumForOverage: 20 },
        quota_groups: [
          {
            display_name: 'Weekly',
            description: 'Weekly quota',
            buckets: [
              {
                bucket_id: 'weekly-model',
                window: 'weekly',
                remaining_fraction: 0.5,
                observed_at: 200,
                reset_time: 'tomorrow',
                display_name: 'Model',
                description: 'Model quota',
              },
            ],
          },
        ],
      },
      health: {
        validation: {
          status: 'requires_action',
          reason: 'VALIDATION_REQUIRED',
          has_verification_link: true,
        },
        oauth: { refresh_blocked: true },
        service_disabled: undefined,
      },
      created_at: 1,
      last_used: 2,
      status: 'rate_limited',
      status_reason: 'rate_limited',
      is_active: true,
      is_active_classic: undefined,
      is_active_ide: true,
      is_active_agy: undefined,
      proxy_priority: 50,
      proxy_enabled: true,
      proxy_configured: true,
    });
    const serialized = JSON.stringify(view);
    expect(serialized).not.toMatch(
      /secret-|access_token|refresh_token|id_token|device_profile|device_history|proxy_url|future_secret|verification_url|model_forwarding_rules|isForbidden|supports_images|max_tokens/,
    );
    expect(serialized).not.toMatch(/raw_value|g1-pro-tier/);
    expect(
      CloudAccountViewSchema.safeParse({
        ...view,
        quota: {
          ...view.quota,
          subscription_status: {
            ...view.quota?.subscription_status,
            raw_value: 'private-upstream-label',
          },
        },
      }).success,
    ).toBe(false);
    expect(CloudAccountViewSchema.safeParse({ ...view, token: account.token }).success).toBe(false);
    expect(
      CloudAccountViewSchema.safeParse({
        ...view,
        quota: { ...view.quota, model_forwarding_rules: { gemini: 'private-routing-target' } },
      }).success,
    ).toBe(false);
    expect(
      CloudAccountViewSchema.safeParse({
        ...view,
        quota: {
          ...view.quota,
          models: { gemini: { percentage: 50, resetTime: 'later', supports_images: true } },
        },
      }).success,
    ).toBe(false);
  });
});
