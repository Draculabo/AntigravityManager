import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  email: text('email').notNull(),
  name: text('name'),
  avatarUrl: text('avatar_url'),
  tokenJson: text('token_json').notNull(),
  quotaJson: text('quota_json'),
  healthJson: text('health_json'),
  deviceProfileJson: text('device_profile_json'),
  deviceHistoryJson: text('device_history_json'),
  createdAt: integer('created_at').notNull(),
  lastUsed: integer('last_used').notNull(),
  status: text('status', { enum: ['active', 'rate_limited', 'expired'] }).default('active'),
  statusReason: text('status_reason'),
  isActive: integer('is_active').notNull().default(0),
  proxyUrl: text('proxy_url'),
  proxyPriority: integer('proxy_priority').notNull().default(50),
  proxyGeminiPriority: integer('proxy_gemini_priority'),
  proxyClaudePriority: integer('proxy_claude_priority'),
  proxyModelPrioritiesJson: text('proxy_model_priorities_json'),
  proxyEnabled: integer('proxy_enabled').notNull().default(1),
  lifecycleGeneration: text('lifecycle_generation'),
  googleUsageIdentityJson: text('google_usage_identity_json'),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const itemTable = sqliteTable('ItemTable', {
  key: text('key').primaryKey(),
  value: text('value'),
});

export const workspaceProfiles = sqliteTable(
  'workspace_profiles',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    accountId: text('account_id').notNull(),
    projectPath: text('project_path').notNull(),
    userDataDir: text('user_data_dir').notNull(),
    createdAt: integer('created_at').notNull(),
    lastLaunchedAt: integer('last_launched_at'),
  },
  (table) => [
    index('idx_workspace_profiles_account_id').on(table.accountId),
    index('idx_workspace_profiles_created_at').on(table.createdAt),
  ],
);

export type WorkspaceProfileSelect = typeof workspaceProfiles.$inferSelect;
export type WorkspaceProfileInsert = typeof workspaceProfiles.$inferInsert;
