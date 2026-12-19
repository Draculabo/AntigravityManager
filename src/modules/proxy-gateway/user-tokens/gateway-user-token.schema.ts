import { z } from 'zod';

export const GATEWAY_USER_TOKEN_PREFIX = 'agm-user-';
export const GATEWAY_USER_TOKEN_PAGE_SIZE = 10;
export const GATEWAY_USER_TOKEN_MAX_KEYS = 128;

const displayText = z
  .string()
  .trim()
  .refine((value) => ![...value].some((character) => character.charCodeAt(0) < 32));
const timestamp = z.int().nonnegative().max(253_402_300_799_999);
const count = z.int().nonnegative();
const modelId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._:/@+-]{1,100}$/);
const cidr = z
  .string()
  .trim()
  .pipe(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]));
const patterns = z
  .array(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._:/@+*?-]{1,100}$/),
  )
  .max(16);

export const gatewayUserTokenIdSchema = z.uuid();

export const gatewayUserTokenSettingsSchema = z.strictObject({
  name: displayText.min(1).max(80),
  description: displayText.max(200),
  expiresAt: timestamp.nullable(),
  enabled: z.boolean(),
  models: z.array(modelId).min(1).max(16).nullable(),
  modelRules: z
    .strictObject({ allow: patterns, deny: patterns })
    .refine((r) => r.allow.length + r.deny.length > 0)
    .nullish(),
  accountId: z.uuid().optional(),
  allowedCidrs: z.array(cidr).max(12),
  requestsPerMinute: z.int().positive().max(100_000).nullable(),
  tokenBudget: z
    .strictObject({
      kind: z.enum(['daily', 'total']),
      limit: z.int().positive().max(1_000_000_000_000),
    })
    .nullable(),
});

export const gatewayUserTokenUsageSchema = z.strictObject({
  requests: count,
  failedRequests: count,
  inputTokens: count,
  outputTokens: count,
  incompleteRequests: count,
  budgetUsedTokens: count,
  budgetRemainingTokens: count.nullable(),
  budgetResetsAt: timestamp.nullable(),
});

export const gatewayUserTokenSummarySchema = gatewayUserTokenSettingsSchema.extend({
  id: gatewayUserTokenIdSchema,
  suffix: z.string().length(4),
  createdAt: timestamp,
  updatedAt: timestamp,
  lastUsedAt: timestamp.nullable(),
  usage: gatewayUserTokenUsageSchema,
});

export const issuedGatewayUserTokenSchema = z.strictObject({
  token: gatewayUserTokenSummarySchema,
  secret: z.string().startsWith(GATEWAY_USER_TOKEN_PREFIX).length(52),
});

export type GatewayUserTokenSettings = z.infer<typeof gatewayUserTokenSettingsSchema>;
export type GatewayUserTokenSummary = z.infer<typeof gatewayUserTokenSummarySchema>;
export type IssuedGatewayUserToken = z.infer<typeof issuedGatewayUserTokenSchema>;
