import { z } from 'zod';
import {
  GATEWAY_USER_TOKEN_MAX_KEYS,
  GATEWAY_USER_TOKEN_PAGE_SIZE,
  gatewayUserTokenIdSchema,
  gatewayUserTokenSettingsSchema,
  gatewayUserTokenSummarySchema,
} from './gateway-user-token.schema';

export const gatewayUserTokenListInputSchema = z.strictObject({
  offset: z.number().int().nonnegative().max(GATEWAY_USER_TOKEN_MAX_KEYS),
});

export const gatewayUserTokenPageSchema = z.strictObject({
  rows: z.array(gatewayUserTokenSummarySchema).max(GATEWAY_USER_TOKEN_PAGE_SIZE),
  total: z.number().int().nonnegative().max(GATEWAY_USER_TOKEN_MAX_KEYS),
});

export const gatewayUserTokenUpdateInputSchema = z.strictObject({
  id: gatewayUserTokenIdSchema,
  settings: gatewayUserTokenSettingsSchema,
});

export const gatewayUserTokenRotateInputSchema = z.strictObject({
  id: gatewayUserTokenIdSchema,
});

export const gatewayUserTokenErrorCodeSchema = z.enum([
  'invalid-input',
  'gateway-key-required',
  'capacity',
  'not-found',
  'operation-failed',
]);

export const gatewayUserTokenErrorDataSchema = z.object({
  gatewayUserTokenCode: gatewayUserTokenErrorCodeSchema,
});

export type GatewayUserTokenListInput = z.infer<typeof gatewayUserTokenListInputSchema>;
export type GatewayUserTokenPage = z.infer<typeof gatewayUserTokenPageSchema>;
export type GatewayUserTokenUpdateInput = z.infer<typeof gatewayUserTokenUpdateInputSchema>;
export type GatewayUserTokenRotateInput = z.infer<typeof gatewayUserTokenRotateInputSchema>;
export type GatewayUserTokenErrorCode = z.infer<typeof gatewayUserTokenErrorCodeSchema>;
