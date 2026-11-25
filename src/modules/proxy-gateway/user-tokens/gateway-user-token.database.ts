import type Database from 'better-sqlite3';
import { z } from 'zod';
import { gatewayUserTokenIdSchema } from './gateway-user-token.schema';

const SCHEMA_VERSION = 1;
const count = z.int().nonnegative();
const optionalCount = count.nullable();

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
  database
    .transaction(() => {
      const version = database.pragma('user_version', { simple: true });
      if (version === SCHEMA_VERSION) {
        return;
      }
      if (
        version !== 0 ||
        database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table'").get()
      ) {
        throw new Error('Unsupported gateway user token storage format');
      }
      database.exec(`
      CREATE TABLE gateway_user_tokens (
        id TEXT PRIMARY KEY,
        credential_hash TEXT NOT NULL UNIQUE,
        credential_generation INTEGER NOT NULL DEFAULT 1,
        suffix TEXT NOT NULL,
        settings TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_used_at INTEGER,
        rate_window_start INTEGER,
        rate_window_requests INTEGER NOT NULL DEFAULT 0,
        requests INTEGER NOT NULL DEFAULT 0,
        failed_requests INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        incomplete_requests INTEGER NOT NULL DEFAULT 0,
        charged_tokens INTEGER NOT NULL DEFAULT 0
      ) STRICT;

      CREATE TABLE gateway_user_token_days (
        token_id TEXT NOT NULL REFERENCES gateway_user_tokens (id),
        window_start INTEGER NOT NULL,
        charged_tokens INTEGER NOT NULL,
        PRIMARY KEY (token_id, window_start)
      ) STRICT;

      CREATE TABLE gateway_user_token_admissions (
        id TEXT PRIMARY KEY,
        token_id TEXT NOT NULL REFERENCES gateway_user_tokens (id),
        day_start INTEGER NOT NULL,
        reserved_tokens INTEGER NOT NULL,
        started_attempts INTEGER NOT NULL DEFAULT 0,
        recorded_attempts INTEGER NOT NULL DEFAULT 0,
        incomplete_attempts INTEGER NOT NULL DEFAULT 0,
        estimated_tokens INTEGER NOT NULL DEFAULT 0,
        request_finished INTEGER NOT NULL DEFAULT 0,
        request_failed INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0
      ) STRICT;

      CREATE INDEX gateway_user_token_admissions_owner
        ON gateway_user_token_admissions (token_id, day_start);
    `);
      database.pragma('user_version = 1');
    })
    .immediate();
  database.pragma('journal_mode = WAL');
  database.pragma('synchronous = FULL');
}
