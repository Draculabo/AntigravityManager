CREATE TABLE IF NOT EXISTS thinking_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS thinking_sessions (session_key TEXT PRIMARY KEY, last_accessed INTEGER NOT NULL, ended_at INTEGER);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS thinking_records (id INTEGER PRIMARY KEY AUTOINCREMENT, session_key TEXT NOT NULL REFERENCES thinking_sessions(session_key) ON DELETE CASCADE,fingerprint TEXT NOT NULL, operation_id TEXT, causal_anchor TEXT, completed_at INTEGER, capture_state TEXT NOT NULL DEFAULT 'legacy', thought BLOB, thought_bytes INTEGER NOT NULL DEFAULT 0, signature TEXT,part_signatures TEXT NOT NULL, signature_bytes INTEGER NOT NULL,tool_ids TEXT NOT NULL, tool_names TEXT NOT NULL, primary_tool_id TEXT, visible TEXT NOT NULL,model TEXT, source_family TEXT, oversized INTEGER NOT NULL DEFAULT 0, oversized_bytes INTEGER,oversized_sha256 TEXT, created_at INTEGER NOT NULL, last_accessed INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_thought_sequence ON thinking_records(session_key,id ASC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_thought_latest ON thinking_records(session_key,id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_thought_tool ON thinking_records(session_key,primary_tool_id) WHERE primary_tool_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_thought_fingerprint ON thinking_records(session_key,fingerprint);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_thought_operation ON thinking_records(session_key,operation_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_thought_causal ON thinking_records(session_key,causal_anchor,model);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS thinking_tool_links(record_id INTEGER NOT NULL REFERENCES thinking_records(id) ON DELETE CASCADE,position INTEGER NOT NULL,completed_at INTEGER NOT NULL,PRIMARY KEY(record_id,position));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_thought_tool_expiry ON thinking_tool_links(completed_at,record_id,position);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_thought_accessed ON thinking_sessions(last_accessed ASC);
