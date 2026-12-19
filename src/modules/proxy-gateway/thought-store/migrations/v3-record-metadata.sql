ALTER TABLE thinking_records ADD COLUMN operation_id TEXT;
--> statement-breakpoint
ALTER TABLE thinking_records ADD COLUMN causal_anchor TEXT;
--> statement-breakpoint
ALTER TABLE thinking_records ADD COLUMN completed_at INTEGER;
--> statement-breakpoint
ALTER TABLE thinking_records ADD COLUMN capture_state TEXT NOT NULL DEFAULT 'legacy';
