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
--> statement-breakpoint
CREATE TABLE gateway_user_token_days (
  token_id TEXT NOT NULL REFERENCES gateway_user_tokens (id),
  window_start INTEGER NOT NULL,
  charged_tokens INTEGER NOT NULL,
  PRIMARY KEY (token_id, window_start)
) STRICT;
--> statement-breakpoint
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
--> statement-breakpoint
CREATE INDEX gateway_user_token_admissions_owner
  ON gateway_user_token_admissions (token_id, day_start);
