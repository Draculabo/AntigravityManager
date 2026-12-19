import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { logger } from '@/shared/logging/logger';
import {
  openDrizzleConnection,
  type DrizzleConnection,
} from '@/shared/persistence/database/dbConnection';
import { TableInfoRowSchema } from '@/shared/persistence/database/types';
import { getCloudAccountsDbPath } from '@/shared/platform/paths';
import bootstrapV2 from './migrations/v2-bootstrap.sql?raw';
import createAccountIndex from './migrations/v2-index-account-id.sql?raw';
import createCreatedAtIndex from './migrations/v2-index-created-at.sql?raw';
import addLastLaunchedAt from './migrations/v2-last-launched-at.sql?raw';

const namesSchema = TableInfoRowSchema.pick({ name: true }).array();

function inspectWorkspaceSchema(raw: DrizzleConnection['raw']) {
  const columns = namesSchema.parse(raw.pragma('table_info(workspace_profiles)'));
  const indexes = namesSchema.parse(raw.pragma('index_list(workspace_profiles)'));
  return {
    missingTable: columns.length === 0,
    missingLastLaunchedAt: !columns.some(({ name }) => name === 'last_launched_at'),
    missingAccountIndex: !indexes.some(({ name }) => name === 'idx_workspace_profiles_account_id'),
    missingCreatedAtIndex: !indexes.some(
      ({ name }) => name === 'idx_workspace_profiles_created_at',
    ),
  };
}

function migrateWorkspaceSchema({ orm, raw }: DrizzleConnection): void {
  if (!Object.values(inspectWorkspaceSchema(raw)).some(Boolean)) {
    return;
  }

  orm.transaction(
    (tx) => {
      const schema = inspectWorkspaceSchema(raw);
      if (schema.missingTable) {
        tx.run(bootstrapV2);
      } else if (schema.missingLastLaunchedAt) {
        tx.run(addLastLaunchedAt);
      }
      if (schema.missingAccountIndex) {
        tx.run(createAccountIndex);
      }
      if (schema.missingCreatedAtIndex) {
        tx.run(createCreatedAtIndex);
      }
    },
    { behavior: 'immediate' },
  );
}

export function openWorkspaceProfileDatabase(customDbPath?: string): DrizzleConnection {
  const dbPath = customDbPath ?? getCloudAccountsDbPath();
  mkdirSync(dirname(dbPath), { recursive: true });
  const connection = openDrizzleConnection(dbPath);
  try {
    migrateWorkspaceSchema(connection);
    return connection;
  } catch (error) {
    logger.error('Failed to initialize workspace database schema', error);
    connection.raw.close();
    throw error;
  }
}
