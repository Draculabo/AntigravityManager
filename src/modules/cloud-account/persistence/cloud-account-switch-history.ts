import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { settings } from '@/shared/persistence/database/schema';
import {
  CLOUD_ACCOUNT_SWITCH_HISTORY_LIMIT,
  CloudAccountSwitchHistoryEntrySchema,
  type CloudAccountSwitchHistoryEntry,
} from '../cloud-account-switch-history.schema';
import { getCloudDb, type DrizzleExecutor } from './cloud-account-db';
import { CloudAccountSettingsStore } from './cloud-account-settings-store';

const SETTING_KEY = 'cloud_account_switch_history_v1';
const StoredHistorySchema = z.array(z.unknown());

function validateHistory(value: unknown): CloudAccountSwitchHistoryEntry[] | null {
  const parsed = StoredHistorySchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  const entries: CloudAccountSwitchHistoryEntry[] = [];
  const seenIds = new Set<string>();
  for (const value of parsed.data) {
    const entry = CloudAccountSwitchHistoryEntrySchema.safeParse(value);
    if (entry.success && !seenIds.has(entry.data.id)) {
      seenIds.add(entry.data.id);
      entries.push(entry.data);
      if (entries.length === CLOUD_ACCOUNT_SWITCH_HISTORY_LIMIT) {
        break;
      }
    }
  }
  return entries.length === 0 && parsed.data.length > 0 ? null : entries;
}

function readHistoryForAppend(transaction: DrizzleExecutor): CloudAccountSwitchHistoryEntry[] {
  const row = transaction
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, SETTING_KEY))
    .get();
  if (!row) {
    return [];
  }
  try {
    return validateHistory(JSON.parse(row.value)) ?? [];
  } catch (error) {
    if (error instanceof SyntaxError) {
      return [];
    }
    throw error;
  }
}

export function listCloudAccountSwitchHistory(): CloudAccountSwitchHistoryEntry[] {
  const value = CloudAccountSettingsStore.readSetting(SETTING_KEY);
  if (value === undefined) {
    return [];
  }
  const entries = validateHistory(value);
  if (!entries) {
    throw new Error('Invalid cloud account switch history');
  }
  return entries;
}

export function recordCloudAccountSwitchHistory(entry: CloudAccountSwitchHistoryEntry): void {
  const validated = CloudAccountSwitchHistoryEntrySchema.parse(entry);
  const { raw, orm } = getCloudDb();
  try {
    orm.transaction(
      (transaction) => {
        const previous = readHistoryForAppend(transaction).filter((row) => row.id !== validated.id);
        const value = JSON.stringify(
          [validated, ...previous].slice(0, CLOUD_ACCOUNT_SWITCH_HISTORY_LIMIT),
        );
        transaction
          .insert(settings)
          .values({ key: SETTING_KEY, value })
          .onConflictDoUpdate({ target: settings.key, set: { value } })
          .run();
      },
      { behavior: 'immediate' },
    );
  } finally {
    raw.close();
  }
}
