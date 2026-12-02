import { z } from 'zod';
import { AntigravityAppTargetSchema } from '@/shared/platform/antigravityAppTarget';
import { CloudAccountIdSchema } from './services/cloud-account-mutation.schema';
import { CloudSwitchStageSchema } from './services/operation-diagnostic.schema';

export const CLOUD_ACCOUNT_SWITCH_HISTORY_LIMIT = 50;

export const CloudAccountSwitchHistoryTriggerSchema = z.enum([
  'manual',
  'quota',
  'rate-limited',
  'quota-and-rate-limited',
]);
export type CloudAccountSwitchHistoryTrigger = z.infer<
  typeof CloudAccountSwitchHistoryTriggerSchema
>;
export type CloudAccountAutoSwitchTrigger = Exclude<CloudAccountSwitchHistoryTrigger, 'manual'>;
export const CloudAccountSwitchHistoryAccountIdSchema = CloudAccountIdSchema.regex(
  /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/,
);

const SwitchHistoryEntryFields = {
  id: z.uuid(),
  accountId: CloudAccountSwitchHistoryAccountIdSchema.nullable(),
  target: AntigravityAppTargetSchema,
  trigger: CloudAccountSwitchHistoryTriggerSchema,
  timestamp: z.int().nonnegative().max(8_640_000_000_000_000),
  durationMs: z.int().nonnegative(),
};

export const CloudAccountSwitchHistoryEntrySchema = z.discriminatedUnion('result', [
  z.strictObject({ ...SwitchHistoryEntryFields, result: z.literal('succeeded') }),
  z.strictObject({
    ...SwitchHistoryEntryFields,
    result: z.literal('failed'),
    stage: CloudSwitchStageSchema,
  }),
]);

export type CloudAccountSwitchHistoryEntry = z.infer<typeof CloudAccountSwitchHistoryEntrySchema>;
