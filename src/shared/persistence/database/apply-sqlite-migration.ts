import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

export function applySqliteMigration(
  transaction: Pick<BetterSQLite3Database, 'run'>,
  migration: string,
): void {
  for (const statement of migration.split('--> statement-breakpoint')) {
    if (statement.trim()) {
      transaction.run(statement);
    }
  }
}
