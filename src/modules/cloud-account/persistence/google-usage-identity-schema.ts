import Database from 'better-sqlite3';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { TableInfoRowSchema } from '@/shared/persistence/database/types';
import addGoogleUsageIdentity from './migrations/add-google-usage-identity-json.sql?raw';

export function ensureGoogleUsageIdentitySchema(database: Database.Database, path: string): void {
  const columns = TableInfoRowSchema.array().parse(database.pragma('table_info(accounts)'));
  if (columns.some((column) => column.name === 'google_usage_identity_json')) {
    return;
  }
  const source = fs.lstatSync(path);
  if (!source.isFile() || source.isSymbolicLink()) {
    throw new Error('Account identity migration requires a regular database file');
  }
  const backupPath = `${path}.google-usage-backup-${Date.now()}-${randomUUID()}`;
  const descriptor = fs.openSync(backupPath, 'wx', 0o600);
  fs.closeSync(descriptor);
  database.prepare('VACUUM INTO ?').run(backupPath);
  const backup = new Database(backupPath, { readonly: true, fileMustExist: true });
  try {
    if (backup.pragma('quick_check', { simple: true }) !== 'ok') {
      throw new Error('Account identity migration backup verification failed');
    }
  } finally {
    backup.close();
  }
  const backupDescriptor = fs.openSync(backupPath, 'r+');
  try {
    fs.fsyncSync(backupDescriptor);
  } finally {
    fs.closeSync(backupDescriptor);
  }
  drizzle(database).transaction(
    (tx) => {
      const current = TableInfoRowSchema.array().parse(database.pragma('table_info(accounts)'));
      if (!current.some((column) => column.name === 'google_usage_identity_json')) {
        tx.run(addGoogleUsageIdentity);
      }
    },
    { behavior: 'immediate' },
  );
}
