import type Database from 'better-sqlite3';
import { and, eq, inArray, notLike } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { z } from 'zod';
import { applySqliteMigration } from '@/shared/persistence/database/apply-sqlite-migration';
import { sqliteSchema } from '@/shared/persistence/database/sqlite-metadata';
import { errorWindowMeta, errorWindowRecords } from './error-window.tables';
import bootstrapV1 from './migrations/v1-bootstrap.sql?raw';

export type ErrorDiagnosticRole = 'app' | 'core';
const ObjectsSchema = z.array(z.object({ name: z.string(), type: z.string() })).max(3);
const RoleSchema = z.object({ value: z.enum(['app', 'core']) });
const OWNED_TABLES = new Set(['error_window_meta', 'error_window_records']);

/** A new dedicated format; unknown databases are refused without rebuilding their data. */
export function initializeErrorWindow(
  database: Database.Database,
  role: ErrorDiagnosticRole,
): void {
  const orm = drizzle(database);
  const version = database.pragma('user_version', { simple: true });
  if (version !== 0 && version !== 1) {
    throw new Error('Unsupported local error diagnostic schema');
  }
  const objects = ObjectsSchema.parse(
    orm
      .select({ name: sqliteSchema.name, type: sqliteSchema.type })
      .from(sqliteSchema)
      .where(
        and(
          notLike(sqliteSchema.name, 'sqlite_%'),
          inArray(sqliteSchema.type, ['table', 'view', 'trigger']),
        ),
      )
      .limit(3)
      .all(),
  );
  if (
    objects.some((entry) => entry.type !== 'table' || !OWNED_TABLES.has(entry.name)) ||
    (version === 0 && objects.length > 0) ||
    (version === 1 && objects.length !== 2)
  ) {
    throw new Error('Local error diagnostic database contains unowned objects');
  }
  if (version === 1) {
    const savedRole = RoleSchema.parse(
      orm
        .select({ value: errorWindowMeta.value })
        .from(errorWindowMeta)
        .where(eq(errorWindowMeta.key, 'role'))
        .get(),
    );
    if (savedRole.value !== role) {
      throw new Error('Local error diagnostic role mismatch');
    }
    orm.select().from(errorWindowRecords).limit(0).all();
  } else {
    database.pragma('auto_vacuum = INCREMENTAL');
    orm.transaction(
      (tx) => {
        applySqliteMigration(tx, bootstrapV1);
        tx.insert(errorWindowMeta).values({ key: 'role', value: role }).run();
        database.pragma('user_version = 1');
      },
      { behavior: 'immediate' },
    );
  }
  database.pragma('journal_mode = WAL');
  database.pragma('synchronous = NORMAL');
  database.pragma('busy_timeout = 0');
}
