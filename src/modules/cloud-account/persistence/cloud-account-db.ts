import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { getCloudAccountsDbPath } from '@/shared/platform/paths';
import { logger } from '@/shared/logging/logger';
import { TableInfoRowSchema } from '@/shared/persistence/database/types';
import {
  configureDatabase,
  openDrizzleConnection,
} from '@/shared/persistence/database/dbConnection';
import * as drizzleSchema from '@/shared/persistence/database/schema';
import { ensureCloudAccountLifecycleSchema } from './cloud-account-lifecycle-schema';
import { ensureGoogleUsageIdentitySchema } from './google-usage-identity-schema';
import addDeviceHistory from './migrations/add-device-history-json.sql?raw';
import addDeviceProfile from './migrations/add-device-profile-json.sql?raw';
import addHealth from './migrations/add-health-json.sql?raw';
import addIsActive from './migrations/add-is-active.sql?raw';
import addProxyClaudePriority from './migrations/add-proxy-claude-priority.sql?raw';
import addProxyEnabled from './migrations/add-proxy-enabled.sql?raw';
import addProxyGeminiPriority from './migrations/add-proxy-gemini-priority.sql?raw';
import addProxyModelPriorities from './migrations/add-proxy-model-priorities.sql?raw';
import addProxyPriority from './migrations/add-proxy-priority.sql?raw';
import addProxyUrl from './migrations/add-proxy-url.sql?raw';
import addStatusReason from './migrations/add-status-reason.sql?raw';
import createAccountsEmailIndex from './migrations/v1-accounts-email-index.sql?raw';
import createAccounts from './migrations/v1-accounts.sql?raw';
import createSettings from './migrations/v1-settings.sql?raw';

export const CLOUD_ACCOUNT_SQLITE_BUSY_TIMEOUT_MS = 3000;

export type DrizzleExecutor = Pick<
  BetterSQLite3Database<typeof drizzleSchema>,
  'insert' | 'update' | 'delete' | 'select'
>;

const legacyColumns = [
  'is_active',
  'device_profile_json',
  'device_history_json',
  'proxy_url',
  'status_reason',
  'health_json',
  'proxy_priority',
  'proxy_enabled',
  'proxy_gemini_priority',
  'proxy_claude_priority',
  'proxy_model_priorities_json',
] as const;

function readAccountColumns(database: Database.Database): Set<string> {
  return new Set(
    TableInfoRowSchema.array()
      .parse(database.pragma('table_info(accounts)'))
      .map(({ name }) => name),
  );
}

function ensureAccountColumns(database: Database.Database, orm: ReturnType<typeof drizzle>): void {
  const existingColumns = readAccountColumns(database);
  if (legacyColumns.every((name) => existingColumns.has(name))) {
    return;
  }

  orm.transaction(
    (tx) => {
      tx.run(createAccounts);
      const columns = readAccountColumns(database);
      if (!columns.has('is_active')) {
        tx.run(addIsActive);
      }
      if (!columns.has('device_profile_json')) {
        tx.run(addDeviceProfile);
      }
      if (!columns.has('device_history_json')) {
        tx.run(addDeviceHistory);
      }
      if (!columns.has('proxy_url')) {
        tx.run(addProxyUrl);
      }
      if (!columns.has('status_reason')) {
        tx.run(addStatusReason);
      }
      if (!columns.has('health_json')) {
        tx.run(addHealth);
      }
      if (!columns.has('proxy_priority')) {
        tx.run(addProxyPriority);
      }
      if (!columns.has('proxy_enabled')) {
        tx.run(addProxyEnabled);
      }
      if (!columns.has('proxy_gemini_priority')) {
        tx.run(addProxyGeminiPriority);
      }
      if (!columns.has('proxy_model_priorities_json')) {
        tx.run(addProxyModelPriorities);
      }
      if (!columns.has('proxy_claude_priority')) {
        tx.run(addProxyClaudePriority);
      }
    },
    { behavior: 'immediate' },
  );
}

function ensureDatabaseInitialized(dbPath: string): void {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let db: Database.Database | null = null;
  try {
    if (typeof Database !== 'function') {
      return;
    }
    db = new Database(dbPath);
    configureDatabase(db, { busyTimeoutMs: CLOUD_ACCOUNT_SQLITE_BUSY_TIMEOUT_MS });

    const orm = drizzle(db);
    ensureAccountColumns(db, orm);
    ensureCloudAccountLifecycleSchema(db);
    ensureGoogleUsageIdentitySchema(db, dbPath);

    orm.run(createAccountsEmailIndex);
    orm.run(createSettings);
  } catch (error) {
    logger.error('Failed to initialize cloud database schema', error);
    throw error;
  } finally {
    if (db) {
      db.close();
    }
  }
}

export function getCloudDb(customDbPath?: string): {
  raw: Database.Database;
  orm: BetterSQLite3Database<typeof drizzleSchema>;
} {
  const dbPath = customDbPath ?? getCloudAccountsDbPath();
  ensureDatabaseInitialized(dbPath);
  return openDrizzleConnection(
    dbPath,
    { readonly: false, fileMustExist: false },
    { busyTimeoutMs: CLOUD_ACCOUNT_SQLITE_BUSY_TIMEOUT_MS },
  );
}

/** Probe an existing table without initializing the profile or reading token columns. */
export function checkAccountDatabaseReadable(): void {
  const { raw, orm } = openDrizzleConnection(
    getCloudAccountsDbPath(),
    { readonly: true, fileMustExist: true },
    { readOnly: true, busyTimeoutMs: 250 },
  );
  try {
    orm.select({ id: drizzleSchema.accounts.id }).from(drizzleSchema.accounts).limit(1).get();
  } finally {
    raw.close();
  }
}
