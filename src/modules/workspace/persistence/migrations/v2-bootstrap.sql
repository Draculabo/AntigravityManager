CREATE TABLE `workspace_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`account_id` text NOT NULL,
	`project_path` text NOT NULL,
	`user_data_dir` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_launched_at` integer
);
