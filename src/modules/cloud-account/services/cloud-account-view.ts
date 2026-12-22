import { z } from 'zod';
import {
  CloudAccountSchema,
  CloudAICreditsSchema,
  CloudOfficialModelIdsSchema,
  type CloudAccount,
} from '@/modules/cloud-account/types';
import {
  isOAuthReauthReason,
  isRateLimitReason,
} from '@/modules/cloud-account/utils/account-status';

const CloudAccountViewHealthSchema = z.strictObject({
  validation: z
    .strictObject({
      status: z.literal('requires_action'),
      reason: z.literal('VALIDATION_REQUIRED'),
      has_verification_link: z.boolean(),
    })
    .optional(),
  oauth: z.strictObject({ refresh_blocked: z.boolean() }).optional(),
  service_disabled: z
    .strictObject({
      status: z.literal('disabled'),
      reason: z.string(),
      has_appeal_link: z.boolean(),
      appeal_url: z.string().optional(),
      appeal_url_link_text: z.string().optional(),
    })
    .optional(),
});

const CloudAccountViewQuotaSchema = z.strictObject({
  models: z.record(
    z.string(),
    z.strictObject({
      percentage: z.number(),
      resetTime: z.string(),
      display_name: z.string().optional(),
    }),
  ),
  official_model_ids: CloudOfficialModelIdsSchema.optional(),
  subscription_tier: z.string().optional(),
  is_forbidden: z.boolean().optional(),
  subscription_status: z
    .strictObject({
      refresh_status: z.enum(['succeeded', 'failed']),
      checked_at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      observation_status: z.enum(['known', 'unrecognized', 'missing']).optional(),
      source: z
        .enum([
          'paid-tier-id',
          'paid-tier-name',
          'current-tier-id',
          'current-tier-name',
          'allowed-free-tier',
          'none',
        ])
        .optional(),
      observed_at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    })
    .optional(),
  ai_credits: CloudAICreditsSchema.strict().optional(),
  quota_groups: z
    .array(
      z.strictObject({
        display_name: z.string(),
        description: z.string().optional(),
        model_ids: z.array(z.string().min(1).max(256)).max(256).optional(),
        buckets: z.array(
          z.strictObject({
            bucket_id: z.string(),
            window: z.string(),
            remaining_fraction: z.number(),
            reset_time: z.string(),
            observed_at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
            display_name: z.string().optional(),
            description: z.string().optional(),
          }),
        ),
      }),
    )
    .optional(),
});

export const CloudAccountViewSchema = CloudAccountSchema.pick({
  id: true,
  provider: true,
  email: true,
  name: true,
  avatar_url: true,
  created_at: true,
  last_used: true,
  status: true,
  is_active: true,
  is_active_classic: true,
  is_active_ide: true,
  is_active_agy: true,
  is_active_acp: true,
  proxy_priority: true,
  proxy_priority_overrides: true,
  proxy_enabled: true,
})
  .extend({
    quota: CloudAccountViewQuotaSchema.optional(),
    health: CloudAccountViewHealthSchema.optional(),
    client_verification: z.strictObject({ has_link: z.boolean() }).optional(),
    status_reason: z
      .enum(['rate_limited', 'oauth_reauth', 'validation_required', 'service_disabled'])
      .optional(),
    proxy_configured: z.boolean(),
  })
  .strict();

export type CloudAccountView = z.infer<typeof CloudAccountViewSchema>;

function trustedAppealUrl(value: string | undefined): string | undefined {
  if (!value || value.length > 512) {
    return undefined;
  }
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      !(
        url.hostname === 'forms.gle' ||
        url.hostname === 'google.com' ||
        url.hostname.endsWith('.google.com')
      )
    ) {
      return undefined;
    }
    return value;
  } catch {
    return undefined;
  }
}

function projectStatusReason(reason: string | undefined): CloudAccountView['status_reason'] {
  if (!reason) {
    return undefined;
  }
  const normalized = reason.toLowerCase();
  if (
    normalized.includes('tos_violation') ||
    normalized.includes('terms of service') ||
    normalized.includes('service has been disabled') ||
    normalized.includes('org_restriction_violation')
  ) {
    return 'service_disabled';
  }
  if (isRateLimitReason(normalized)) {
    return 'rate_limited';
  }
  if (isOAuthReauthReason(normalized) || normalized.includes('unauthorized')) {
    return 'oauth_reauth';
  }
  return 'validation_required';
}

/** An allowlisted MessagePort payload; future persistence fields cannot enter by spread. */
export function projectCloudAccountView(account: CloudAccount): CloudAccountView {
  const appealUrl = trustedAppealUrl(account.health?.service_disabled?.appeal_url);
  return CloudAccountViewSchema.parse({
    id: account.id,
    provider: account.provider,
    email: account.email,
    name: account.name,
    avatar_url: account.avatar_url,
    quota: account.quota
      ? {
          models: Object.fromEntries(
            Object.entries(account.quota.models).map(([modelId, info]) => [
              modelId,
              {
                percentage: info.percentage,
                resetTime: info.resetTime,
                display_name: info.display_name,
              },
            ]),
          ),
          official_model_ids: account.quota.official_model_ids,
          subscription_tier: account.quota.subscription_tier,
          is_forbidden: account.quota.is_forbidden === true || account.quota.isForbidden === true,
          subscription_status: account.quota.subscription
            ? {
                refresh_status: account.quota.subscription.refresh_status,
                checked_at: account.quota.subscription.checked_at,
                observation_status: account.quota.subscription.observation?.status,
                source: account.quota.subscription.observation?.source,
                observed_at: account.quota.subscription.observation?.observed_at,
              }
            : undefined,
          ai_credits: account.quota.ai_credits
            ? {
                credits: account.quota.ai_credits.credits,
                expiryDate: account.quota.ai_credits.expiryDate,
                ...(account.quota.ai_credits.minimumForOverage === undefined
                  ? {}
                  : { minimumForOverage: account.quota.ai_credits.minimumForOverage }),
              }
            : undefined,
          quota_groups: account.quota.quota_groups?.map((group) => ({
            display_name: group.display_name,
            description: group.description,
            model_ids: group.model_ids,
            buckets: group.buckets.map((bucket) => ({
              bucket_id: bucket.bucket_id,
              window: bucket.window,
              remaining_fraction: bucket.remaining_fraction,
              reset_time: bucket.reset_time,
              observed_at: bucket.observed_at,
              display_name: bucket.display_name,
              description: bucket.description,
            })),
          })),
        }
      : undefined,
    health: account.health
      ? {
          validation: account.health.validation
            ? {
                status: account.health.validation.status,
                reason: account.health.validation.reason,
                has_verification_link: Boolean(account.health.validation.verification_url),
              }
            : undefined,
          oauth: account.health.oauth
            ? { refresh_blocked: account.health.oauth.refresh_blocked }
            : undefined,
          service_disabled: account.health.service_disabled
            ? {
                status: account.health.service_disabled.status,
                reason: account.health.service_disabled.reason,
                has_appeal_link: Boolean(appealUrl),
                appeal_url: appealUrl,
                appeal_url_link_text: account.health.service_disabled.appeal_url_link_text,
              }
            : undefined,
        }
      : undefined,
    created_at: account.created_at,
    last_used: account.last_used,
    status: account.status,
    status_reason: account.health?.service_disabled
      ? 'service_disabled'
      : projectStatusReason(account.status_reason),
    is_active: account.is_active,
    is_active_classic: account.is_active_classic,
    is_active_ide: account.is_active_ide,
    is_active_agy: account.is_active_agy,
    is_active_acp: account.is_active_acp,
    proxy_priority: account.proxy_priority ?? 50,
    ...(account.proxy_priority_overrides && {
      proxy_priority_overrides: account.proxy_priority_overrides,
    }),
    proxy_enabled: account.proxy_enabled !== false,
    proxy_configured: Boolean(account.proxy_url),
  });
}
