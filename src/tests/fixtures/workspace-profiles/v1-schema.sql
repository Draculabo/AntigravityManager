CREATE TABLE workspace_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account_id TEXT NOT NULL,
  project_path TEXT NOT NULL,
  user_data_dir TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
