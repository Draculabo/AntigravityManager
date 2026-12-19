ALTER TABLE upstream_attempts ADD COLUMN account_subject_hash TEXT;
--> statement-breakpoint
ALTER TABLE upstream_attempts ADD COLUMN account_grant_hash TEXT;
