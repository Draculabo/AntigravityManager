CREATE TABLE error_window_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE error_window_records(sequence INTEGER PRIMARY KEY AUTOINCREMENT,record_id TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,source TEXT NOT NULL,category TEXT NOT NULL,request_id TEXT,attempt_id TEXT,status INTEGER,message TEXT NOT NULL,body TEXT NOT NULL,bytes INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX idx_error_window_oldest ON error_window_records(created_at,sequence);
--> statement-breakpoint
CREATE INDEX idx_error_window_request ON error_window_records(request_id,sequence);
--> statement-breakpoint
CREATE INDEX idx_error_window_sizes ON error_window_records(bytes);
