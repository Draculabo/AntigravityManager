import type Database from 'better-sqlite3';
import { and, inArray, notLike } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { applySqliteMigration } from '@/shared/persistence/database/apply-sqlite-migration';
import { sqliteSchema } from '@/shared/persistence/database/sqlite-metadata';
import resetOwnedTables from './migrations/v2-reset-owned-tables.sql?raw';
import bootstrapV3 from './migrations/v3-bootstrap.sql?raw';
import addRecordMetadata from './migrations/v3-record-metadata.sql?raw';
import { thinkingMeta, thinkingRecords } from './thought-store.schema';

const SCHEMA_VERSION = 3;
const OWNED_TABLES = new Set([
  'thinking_meta',
  'thinking_sessions',
  'thinking_records',
  'thinking_tool_links',
]);

/** Replaces scalar-only history, without migrating it or deleting database files. */
export function initializeThoughtStoreSchema(database: Database.Database): void {
  const version = Number(database.pragma('user_version', { simple: true }));
  if (!Number.isInteger(version) || version < 0 || version > SCHEMA_VERSION) {
    throw new Error(`Unsupported Thought Store schema version: ${version}`);
  }
  // Never reset a database containing another feature's data, even if a caller
  // accidentally supplies its path. SQLite owns WAL/SHM and transaction rollback.
  const orm = drizzle(database);
  const objects = orm
    .select()
    .from(sqliteSchema)
    .where(
      and(
        notLike(sqliteSchema.name, 'sqlite_%'),
        inArray(sqliteSchema.type, ['table', 'view', 'trigger']),
      ),
    )
    .all();
  if (objects.some((entry) => entry.type !== 'table' || !OWNED_TABLES.has(entry.name))) {
    throw new Error('Thought Store database contains unowned objects; replacement refused');
  }
  orm.transaction(
    (tx) => {
      if (version < 2) {
        applySqliteMigration(tx, resetOwnedTables);
      }
      if (version === 2) {
        applySqliteMigration(tx, addRecordMetadata);
      }
      applySqliteMigration(tx, bootstrapV3);
      const value = String(SCHEMA_VERSION);
      tx.insert(thinkingMeta)
        .values({ key: 'schema_version', value })
        .onConflictDoUpdate({ target: thinkingMeta.key, set: { value } })
        .run();
      // Readback belongs to the same transaction; failure rolls back the reset.
      tx.select({
        partSignatures: thinkingRecords.partSignatures,
        signatureBytes: thinkingRecords.signatureBytes,
        operationId: thinkingRecords.operationId,
        causalAnchor: thinkingRecords.causalAnchor,
        completedAt: thinkingRecords.completedAt,
        captureState: thinkingRecords.captureState,
      })
        .from(thinkingRecords)
        .limit(0)
        .all();
      database.pragma(`user_version = ${SCHEMA_VERSION}`);
    },
    { behavior: 'immediate' },
  );
}
