ALTER TABLE request_logs ADD COLUMN token_id TEXT;

CREATE INDEX idx_request_token_timestamp
  ON request_logs(token_id, timestamp DESC)
  WHERE token_id IS NOT NULL;
