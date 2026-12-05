import type Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import { applySqliteMigration } from '@/shared/persistence/database/apply-sqlite-migration';
import { sqliteSchema } from '@/shared/persistence/database/sqlite-metadata';
import { gatewayUserTokenIdSchema } from './gateway-user-token.schema';
import bootstrapV1 from './migrations/v1-bootstrap.sql?raw';

const SCHEMA_VERSION = 1;
const count = z.int().nonnegative();
const optionalCount = count.nullable();

export const gatewayUserTokens = sqliteTable('gateway_user_tokens', {
  id: text('id').primaryKey(),
  credential_hash: text().notNull().unique(),
  credential_generation: integer().notNull().default(1),
  suffix: text('suffix').notNull(),
  settings: text('settings').notNull(),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  last_used_at: integer(),
  rate_window_start: integer(),
  rate_window_requests: integer().notNull().default(0),
  requests: integer().notNull().default(0),
  failed_requests: integer().notNull().default(0),
  input_tokens: integer().notNull().default(0),
  output_tokens: integer().notNull().default(0),
  incomplete_requests: integer().notNull().default(0),
  charged_tokens: integer().notNull().default(0),
});

export const gatewayUserTokenDays = sqliteTable('gateway_user_token_days', {
  token_id: text()
    .notNull()
    .references(() => gatewayUserTokens.id),
  window_start: integer().notNull(),
  charged_tokens: integer().notNull(),
});

export const gatewayUserTokenAdmissions = sqliteTable('gateway_user_token_admissions', {
  id: text().primaryKey(),
  token_id: text()
    .notNull()
    .references(() => gatewayUserTokens.id),
  day_start: integer().notNull(),
  reserved_tokens: integer().notNull(),
  started_attempts: integer().notNull().default(0),
  recorded_attempts: integer().notNull().default(0),
  incomplete_attempts: integer().notNull().default(0),
  estimated_tokens: integer().notNull().default(0),
  request_finished: integer().notNull().default(0),
  request_failed: integer().notNull().default(0),
  input_tokens: integer().notNull().default(0),
  output_tokens: integer().notNull().default(0),
});

export const tokenRowSchema = z.object({
  id: gatewayUserTokenIdSchema,
  credential_generation: count,
  suffix: z.string().length(4),
  settings: z.string().max(4_096),
  created_at: count,
  updated_at: count,
  last_used_at: optionalCount,
  rate_window_start: optionalCount,
  rate_window_requests: count,
  requests: count,
  failed_requests: count,
  input_tokens: count,
  output_tokens: count,
  incomplete_requests: count,
  charged_tokens: count,
});

export const admissionRowSchema = z
  .object({
    id: z.uuid(),
    token_id: gatewayUserTokenIdSchema,
    day_start: count,
    reserved_tokens: count,
    started_attempts: count,
    recorded_attempts: count,
    incomplete_attempts: count,
    estimated_tokens: count,
    request_finished: z.union([z.literal(0), z.literal(1)]),
    request_failed: z.union([z.literal(0), z.literal(1)]),
    input_tokens: count,
    output_tokens: count,
  })
  .refine(({ started_attempts, recorded_attempts, incomplete_attempts }) => {
    return started_attempts >= recorded_attempts && recorded_attempts >= incomplete_attempts;
  });

export type TokenRow = z.infer<typeof tokenRowSchema>;
export type AdmissionRow = z.infer<typeof admissionRowSchema>;

export function initializeGatewayUserTokenDatabase(database: Database.Database): void {
  database.pragma('foreign_keys = ON');
  database.pragma('busy_timeout = 3000');
  drizzle(database).transaction(
    (tx) => {
      const version = database.pragma('user_version', { simple: true });
      if (version === SCHEMA_VERSION) {
        return;
      }
      if (
        version !== 0 ||
        tx
          .select({ name: sqliteSchema.name })
          .from(sqliteSchema)
          .where(eq(sqliteSchema.type, 'table'))
          .limit(1)
          .get()
      ) {
        throw new Error('Unsupported gateway user token storage format');
      }
      applySqliteMigration(tx, bootstrapV1);
      database.pragma('user_version = 1');
    },
    { behavior: 'immediate' },
  );
  database.pragma('journal_mode = WAL');
  database.pragma('synchronous = FULL');
}
