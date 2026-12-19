import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import createIfMissing from './migrations/ide-item-table-if-missing.sql?raw';
import create from './migrations/ide-item-table.sql?raw';

export function ensureClientItemTable(database: Pick<BetterSQLite3Database, 'run'>): void {
  database.run(createIfMissing);
}

export function createClientItemTable(database: Pick<BetterSQLite3Database, 'run'>): void {
  database.run(create);
}
