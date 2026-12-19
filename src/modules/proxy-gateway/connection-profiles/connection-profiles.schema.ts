import { z } from 'zod';
import {
  builtinCodingToolIds,
  codingToolProtocols,
  codingToolSdks,
  getBuiltinCodingTool,
} from './builtin-coding-tools';

const id = z.string().uuid();
const model = z.string().trim().min(1).max(256);
export const ConnectionProfileClientSchema = z.enum(builtinCodingToolIds);
const address = z
  .string()
  .url()
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) {
      return false;
    }
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  });
export const ConnectionProfileConfigurationSchema = z.strictObject({
  name: z.string().trim().min(1).max(128),
  client: ConnectionProfileClientSchema,
  baseUrl: address,
  protocol: z.enum(codingToolProtocols),
  sdk: z.enum(codingToolSdks).nullable(),
  models: z.array(model).min(1).max(256),
  activateModel: model.nullable(),
  version: z.enum(['v1', 'v2']).nullable(),
  discoverModels: z.boolean(),
  dshProfile: z
    .string()
    .regex(/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/)
    .max(128)
    .nullable(),
});
export function supportedConnectionProfile(
  value: z.infer<typeof ConnectionProfileConfigurationSchema>,
) {
  const tool = getBuiltinCodingTool(value.client);
  return (
    (value.activateModel === null
      ? !tool.requiresActiveModel
      : value.models.includes(value.activateModel)) &&
    (value.version !== null) === (tool.defaultVersion !== undefined) &&
    (value.dshProfile !== null) === (tool.defaultDshProfile !== undefined) &&
    (!value.discoverModels || tool.discoversModels === true) &&
    tool.connections.some(({ protocol, sdk }) => value.protocol === protocol && value.sdk === sdk)
  );
}
export const ConnectionProfileSaveInputSchema = ConnectionProfileConfigurationSchema.extend({
  id: id.optional(),
  expectedRevision: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  credentialSource: z.enum(['keep', 'manager-default', 'opencode-dedicated', 'client-configured']),
}).refine(supportedConnectionProfile);
export const ConnectionProfileViewSchema = ConnectionProfileConfigurationSchema.extend({
  id,
  credentialConfigured: z.boolean(),
  applied: z.boolean(),
  revision: z.string().regex(/^[0-9a-f]{64}$/),
});
export const ConnectionProfileInputSchema = z.strictObject({ id });
export const ConnectionProfileDeleteInputSchema = ConnectionProfileInputSchema.extend({
  expectedRevision: z.string().regex(/^[0-9a-f]{64}$/),
});
export const ConnectionProfilePreviewInputSchema = ConnectionProfileInputSchema.extend({
  action: z.enum(['apply', 'remove']),
});
export const ConnectionProfileMutateInputSchema = ConnectionProfilePreviewInputSchema.extend({
  expectedSourceHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export const ConnectionProfilePreviewSchema = z.strictObject({
  id,
  action: z.enum(['apply', 'remove']),
  configPath: z.string(),
  sourceHash: z.string().regex(/^[0-9a-f]{64}$/),
  additionalConfigPath: z.string().optional(),
  changed: z.boolean(),
  nativeMode: z.enum(['provider', 'single-active']),
});
export const ConnectionProfileResultSchema = z.strictObject({
  configPath: z.string(),
  changed: z.boolean(),
  restartRequired: z.boolean(),
});
export const ConnectionProfileErrorCodeSchema = z.enum([
  'conflict',
  'invalid-config',
  'read-failed',
  'key-missing',
  'account-lock-required',
  'backup-failed',
  'write-failed',
  'write-unconfirmed',
  'receipt-failed',
  'unavailable',
  'operation-failed',
]);
export type ConnectionProfileView = z.infer<typeof ConnectionProfileViewSchema>;
export type ConnectionProfileSaveInput = z.infer<typeof ConnectionProfileSaveInputSchema>;
export type ConnectionProfilePreviewInput = z.infer<typeof ConnectionProfilePreviewInputSchema>;
export type ConnectionProfileMutateInput = z.infer<typeof ConnectionProfileMutateInputSchema>;
export class ConnectionProfileError extends Error {
  constructor(
    readonly code: z.infer<typeof ConnectionProfileErrorCodeSchema>,
    cause?: unknown,
  ) {
    super(`Connection profile operation ${code}`, { cause });
  }
}
