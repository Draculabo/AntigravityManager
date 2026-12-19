import { z } from 'zod';
import { ErrorDiagnosticsConfigSchema } from '@/modules/error-diagnostics/configuration';
import { DEFAULT_MIN_UPLOAD_MBPS } from '@/shared/network/upload-budget';

export const UpstreamProxyConfigSchema = z.object({
  enabled: z.boolean(),
  url: z.string(),
});

export const GatewayNetworkConfigSchema = z.object({
  lan_access: z.boolean().default(false),
  ip_filter_mode: z
    .enum(['off', 'allowlist', 'blocklist', 'allowlist-and-blocklist'])
    .default('off'),
  ip_allowlist: z.array(z.string().trim().min(1).max(128)).max(256).default([]),
  ip_blocklist: z.array(z.string().trim().min(1).max(128)).max(256).default([]),
  allowlist_takes_precedence: z.boolean().default(true),
  trusted_proxy_cidrs: z.array(z.string().trim().min(1).max(128)).max(64).default([]),
});

export const ProxyExperimentalConfigSchema = z.object({
  thinking_only_recovery: z.boolean().optional(),
  enable_cloud_code_meta: z.boolean().default(false),
  allow_local_video_paths: z.boolean().default(false),
  context_cache_enabled: z.boolean().default(true),
});

export const ImageSchedulerConfigSchema = z.object({
  per_account_concurrency: z.number().int().nonnegative().default(4),
  send_window_enabled: z.boolean().default(false),
  send_window_strategy: z.enum(['count', 'memory']).default('count'),
  send_window_count: z.number().int().nonnegative().max(256).default(10),
  send_window_memory_mib: z.number().int().positive().max(512).default(32),
  send_window_strip_remote_urls: z.boolean().default(false),
});

export const CoworkCompactionConfigSchema = z.object({
  auto_enabled: z.boolean().default(false),
  manual_enabled: z.boolean().default(false),
  auto_threshold: z.number().int().min(50_000).max(2_000_000).default(200_000),
  trusted_client_key_hashes: z
    .array(z.string().regex(/^[a-f0-9]{64}$/u))
    .max(32)
    .default([]),
});

export const ThinkingBudgetConfigSchema = z.object({
  control_source: z.enum(['gateway', 'client']).default('gateway'),
  flash_low: z.number().int().min(-1).max(131072).default(1000),
  flash_medium: z.number().int().min(-1).max(131072).default(4000),
  flash_high: z.number().int().min(-1).max(131072).default(-1),
  flash_tiered: z.number().int().min(-1).max(131072).default(-1),
  pro_low: z.number().int().min(-1).max(131072).default(1001),
  pro_high: z.number().int().min(-1).max(131072).default(10001),
  claude_budget: z.number().int().min(-1).max(131072).default(-1),
  claude_low: z.number().int().min(-1).max(131072).default(-1),
  claude_medium: z.number().int().min(-1).max(131072).default(-1),
  claude_high: z.number().int().min(-1).max(131072).default(-1),
});
export const GlobalSystemPromptConfigSchema = z.object({
  enabled: z.boolean().default(false),
  content: z.string().default(''),
});

export const TrafficAuditConfigSchema = z.object({
  enabled: z.boolean().default(true),
  capture_successful_probes: z.boolean().default(false),
  max_disk_mib: z.number().int().min(128).max(16_384).default(1024),
  max_rows: z.number().int().min(1_000).max(1_000_000).default(100_000),
  max_queue_records: z.number().int().min(32).max(4096).default(512),
  max_queue_mib: z.number().int().min(16).max(64).default(16),
});

export const ThoughtStoreConfigSchema = z.object({
  enabled: z.boolean().default(true),
  retention_days: z.number().int().min(1).max(3650).default(15),
  max_sessions: z.number().int().min(1).max(2000).default(2000),
  max_turns_per_session: z.number().int().min(10).max(10_000).default(600),
  max_session_mib: z.number().int().min(1).max(64).default(64),
  max_disk_mib: z.number().int().min(128).max(16_384).default(1024),
});

/**
 * One user-declared model alias.
 *
 * Supersedes the two legacy maps (`custom_mapping`, `anthropic_mapping`), which could not
 * express order or an alias parked without deleting it. A list can: it keeps the order the
 * user sees, and `enabled: false` retires a route without losing what it pointed at.
 */
export const ModelAliasRouteSchema = z.object({
  alias: z.string().trim().min(1),
  target: z.string().trim().min(1),
  enabled: z.boolean().default(true),
  published: z.boolean().optional(),
});

export const WeeklyBoostSchema = z.strictObject({
  family: z.enum(['gemini', 'claude']),
  targets: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(256),
        resetAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      }),
    )
    .min(1),
});
export type WeeklyBoost = z.infer<typeof WeeklyBoostSchema>;

const modelPattern = z.string().trim().min(1).max(256);
const routingAccountId = z.string().trim().min(1).max(256);
export const ModelRoutingRulesSchema = z.strictObject({
  accounts: z
    .array(
      z.strictObject({
        accountId: routingAccountId,
        mode: z.enum(['allow', 'deny']),
        patterns: z.array(modelPattern).min(1).max(256),
      }),
    )
    .refine((rows) => new Set(rows.map((row) => row.accountId)).size === rows.length),
  bindings: z
    .array(
      z.strictObject({
        pattern: modelPattern,
        policy: z.enum(['exclusive', 'priority']),
        accountIds: z.array(routingAccountId).min(1),
        enabled: z.boolean(),
      }),
    )
    .max(256),
});
export type ModelRoutingRules = z.infer<typeof ModelRoutingRulesSchema>;

export const ProxyConfigSchema = z.object({
  model_routing_rules: ModelRoutingRulesSchema.optional(),
  text_scheduler: z
    .strictObject({
      per_account_concurrency: z.int().nonnegative().optional(),
      per_account_rpm: z.int().nonnegative().optional(),
      per_account_model_rpm: z.int().nonnegative().optional(),
      saturation_wait_seconds: z.int().nonnegative().optional(),
    })
    .optional(),
  weekly_boost: WeeklyBoostSchema.nullable().optional(),
  enabled: z.boolean(),
  port: z.number(),
  api_key: z.string(),
  auto_start: z.boolean(),
  backend_canary_enabled: z.boolean().default(true),
  parity_enabled: z.boolean().default(false),
  quota_aware_scheduling_enabled: z.boolean().default(true),
  weekly_quota_priority_enabled: z.boolean().default(false),
  parity_shadow_enabled: z.boolean().default(false),
  parity_kill_switch: z.boolean().default(false),
  parity_no_go_mismatch_rate: z.number().default(0.15),
  parity_no_go_error_rate: z.number().default(0.4),
  scheduling_mode: z.enum(['cache-first', 'balance', 'performance-first']).default('balance'),
  account_selection_strategy: z.enum(['balanced', 'account-first']).default('balanced'),
  max_wait_seconds: z.number().default(60),
  preferred_account_id: z.string().default(''),
  circuit_breaker_enabled: z.boolean().default(true),
  circuit_breaker_backoff_steps: z.array(z.number()).default([60, 300, 1800, 7200]),
  gemini_quota_only: z.boolean().default(false),
  only_raw_quota_models: z.boolean().default(false),
  model_aliases: z.array(ModelAliasRouteSchema).default([]),
  // Superseded by `model_aliases`; kept so an existing config still loads, and emptied by the
  // migration on the first load or save.
  custom_mapping: z.record(z.string(), z.string()).default({}),
  anthropic_mapping: z.record(z.string(), z.string()), // Mapping table
  request_timeout: z.number().default(120), // Non-generation transport timeout in seconds
  allow_extended_ttft_budget: z.boolean().optional(),
  generation_timeout: z.number().finite().int().min(1).max(3600).default(270),
  min_upload_mbps: z.number().finite().min(0.1).max(1000).default(DEFAULT_MIN_UPLOAD_MBPS),
  global_system_prompt: GlobalSystemPromptConfigSchema.default({
    enabled: false,
    content: '',
  }),
  traffic_audit: TrafficAuditConfigSchema.default({
    enabled: true,
    capture_successful_probes: false,
    max_disk_mib: 1024,
    max_rows: 100_000,
    max_queue_records: 512,
    max_queue_mib: 16,
  }),
  thought_store: ThoughtStoreConfigSchema.default({
    enabled: true,
    retention_days: 15,
    max_sessions: 2000,
    max_turns_per_session: 600,
    max_session_mib: 64,
    max_disk_mib: 1024,
  }),
  image_scheduler: ImageSchedulerConfigSchema.default({
    per_account_concurrency: 4,
    send_window_enabled: false,
    send_window_strategy: 'count',
    send_window_count: 10,
    send_window_memory_mib: 32,
    send_window_strip_remote_urls: false,
  }),
  cowork_compaction: CoworkCompactionConfigSchema.default({
    auto_enabled: false,
    manual_enabled: false,
    auto_threshold: 200_000,
    trusted_client_key_hashes: [],
  }),
  thinking_budget: ThinkingBudgetConfigSchema.default({
    control_source: 'gateway',
    flash_low: 1000,
    flash_medium: 4000,
    flash_high: -1,
    flash_tiered: -1,
    pro_low: 1001,
    pro_high: 10001,
    claude_budget: -1,
    claude_low: -1,
    claude_medium: -1,
    claude_high: -1,
  }),
  network: GatewayNetworkConfigSchema.default({
    lan_access: false,
    ip_filter_mode: 'off',
    ip_allowlist: [],
    ip_blocklist: [],
    allowlist_takes_precedence: true,
    trusted_proxy_cidrs: [],
  }),
  upstream_proxy: UpstreamProxyConfigSchema,
  experimental: ProxyExperimentalConfigSchema.default({
    thinking_only_recovery: true,
    enable_cloud_code_meta: false,
    allow_local_video_paths: false,
    context_cache_enabled: true,
  }),
});

export const AppConfigSchema = z.object({
  language: z.string(),
  theme: z.string(),
  auto_refresh: z.boolean(),
  refresh_interval: z.number(), // minutes
  auto_sync: z.boolean(),
  sync_interval: z.number(), // minutes
  auto_startup: z.boolean(),
  start_in_tray: z.boolean().default(false),
  error_reporting_enabled: z.boolean(),
  telemetry_enabled: z.boolean().default(true),
  clarity_enabled: z.boolean().default(true),
  privacy_consent_asked: z.boolean().optional().default(false), // Optional for backward compatibility
  default_export_path: z.string().nullable().optional(), // Export path
  model_visibility: z.record(z.string(), z.boolean()).default({}), // Model visibility preferences
  provider_groupings_enabled: z.boolean().default(false), // Enable provider groupings UI
  grid_layout: z.enum(['auto', '2-col', '3-col', 'list', 'compact']).default('auto'), // Account card grid layout
  account_sort_model: z.string().trim().min(1).max(256).nullable().optional(),
  account_sort: z
    .enum(['recently-used', 'quota-overall', 'quota-claude', 'quota-pro3', 'quota-flash'])
    .default('recently-used'),
  account_tier_filter: z.array(z.string()).default([]),
  quota_alert_enabled: z.boolean().default(false),
  quota_alert_threshold: z.number().default(20),
  ai_credits_alert_enabled: z.boolean().default(false),
  ai_credits_alert_threshold: z.number().default(5000),
  antigravity_executable: z.string().nullable().optional().default(null),
  antigravity_ide_executable: z.string().nullable().optional().default(null),
  antigravity_cli_executable: z.string().nullable().optional().default(null),
  antigravity_args: z.array(z.string()).optional().default([]),
  antigravity_ide_args: z.array(z.string()).optional().default([]),
  proxy: ProxyConfigSchema,
  error_diagnostics: ErrorDiagnosticsConfigSchema.default({ max_storage_mib: 500 }),
});

export type ModelAliasRoute = z.infer<typeof ModelAliasRouteSchema>;
export type UpstreamProxyConfig = z.infer<typeof UpstreamProxyConfigSchema>;
export type ProxyExperimentalConfig = z.infer<typeof ProxyExperimentalConfigSchema>;
export type GlobalSystemPromptConfig = z.infer<typeof GlobalSystemPromptConfigSchema>;
export type TrafficAuditConfig = z.infer<typeof TrafficAuditConfigSchema>;
export type ThoughtStoreConfig = z.infer<typeof ThoughtStoreConfigSchema>;
export type ImageSchedulerConfig = z.infer<typeof ImageSchedulerConfigSchema>;
export type CoworkCompactionConfig = z.infer<typeof CoworkCompactionConfigSchema>;
export type ThinkingBudgetConfig = z.infer<typeof ThinkingBudgetConfigSchema>;
export type GatewayNetworkConfig = z.infer<typeof GatewayNetworkConfigSchema>;
export type ProxyConfig = z.infer<typeof ProxyConfigSchema>;
export type AppConfig = z.infer<typeof AppConfigSchema>;

export const DEFAULT_APP_CONFIG: AppConfig = {
  error_diagnostics: { max_storage_mib: 500 },
  language: 'en',
  theme: 'dark',
  auto_refresh: false,
  refresh_interval: 15,
  auto_sync: false,
  sync_interval: 5,
  auto_startup: false,
  start_in_tray: false,
  error_reporting_enabled: true,
  telemetry_enabled: true,
  clarity_enabled: true,
  privacy_consent_asked: false, // Whether the user has been asked for consent
  default_export_path: null,
  model_visibility: {}, // Model visibility preferences
  provider_groupings_enabled: false, // Enable provider groupings UI
  grid_layout: 'auto' as const, // Account card grid layout
  account_sort: 'recently-used' as const,
  account_tier_filter: [],
  quota_alert_enabled: false,
  quota_alert_threshold: 20,
  ai_credits_alert_enabled: false,
  ai_credits_alert_threshold: 5000,
  antigravity_executable: null,
  antigravity_ide_executable: null,
  antigravity_cli_executable: null,
  antigravity_args: [],
  antigravity_ide_args: [],
  proxy: {
    enabled: false,
    port: 8045,
    api_key: '', // Generated dynamically if default needed
    auto_start: false,
    backend_canary_enabled: true,
    parity_enabled: false,
    quota_aware_scheduling_enabled: true,
    weekly_quota_priority_enabled: false,
    account_selection_strategy: 'balanced',
    parity_shadow_enabled: false,
    parity_kill_switch: false,
    parity_no_go_mismatch_rate: 0.15,
    parity_no_go_error_rate: 0.4,
    scheduling_mode: 'balance',
    max_wait_seconds: 60,
    preferred_account_id: '',
    circuit_breaker_enabled: true,
    circuit_breaker_backoff_steps: [60, 300, 1800, 7200],
    model_aliases: [],
    gemini_quota_only: false,
    only_raw_quota_models: false,
    custom_mapping: {},
    anthropic_mapping: {},
    request_timeout: 120,
    generation_timeout: 270,
    min_upload_mbps: DEFAULT_MIN_UPLOAD_MBPS,
    global_system_prompt: {
      enabled: false,
      content: '',
    },
    traffic_audit: {
      enabled: true,
      capture_successful_probes: false,
      max_disk_mib: 1024,
      max_rows: 100_000,
      max_queue_records: 512,
      max_queue_mib: 16,
    },
    thought_store: {
      enabled: true,
      retention_days: 15,
      max_sessions: 2000,
      max_turns_per_session: 600,
      max_session_mib: 64,
      max_disk_mib: 1024,
    },
    image_scheduler: {
      per_account_concurrency: 4,
      send_window_enabled: false,
      send_window_strategy: 'count',
      send_window_count: 10,
      send_window_memory_mib: 32,
      send_window_strip_remote_urls: false,
    },
    cowork_compaction: {
      auto_enabled: false,
      manual_enabled: false,
      auto_threshold: 200_000,
      trusted_client_key_hashes: [],
    },
    thinking_budget: {
      control_source: 'gateway',
      flash_low: 1000,
      flash_medium: 4000,
      flash_high: -1,
      flash_tiered: -1,
      pro_low: 1001,
      pro_high: 10001,
      claude_budget: -1,
      claude_low: -1,
      claude_medium: -1,
      claude_high: -1,
    },
    network: {
      lan_access: false,
      ip_filter_mode: 'off',
      ip_allowlist: [],
      ip_blocklist: [],
      allowlist_takes_precedence: true,
      trusted_proxy_cidrs: [],
    },
    upstream_proxy: {
      enabled: false,
      url: '',
    },
    experimental: {
      thinking_only_recovery: true,
      enable_cloud_code_meta: false,
      allow_local_video_paths: false,
      context_cache_enabled: true,
    },
  },
};
