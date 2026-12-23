import { z } from 'zod';

export const sessionActivityRefreshIntervalMs = 3000;

export const SessionActivityStorageSchema = z.enum(['desktop', 'ide', 'cli']);
export const SessionActivityClientSchema = z.enum(['app', 'ide', 'cli', 'app-or-ide']);
export const SessionActivityStatusSchema = z.enum([
  'awaiting-confirmation',
  'running',
  'recently-active',
  'finished',
  'unknown',
]);
export const SessionActivityOpenActionSchema = z.enum(['open-workspace', 'resume-cli']);

export const SessionActivityRefSchema = z.object({
  storage: SessionActivityStorageSchema,
  id: z.string().uuid(),
});

export const SessionActivityWorkspaceClientSchema = z.enum(['app', 'ide']);
export const SessionActivityOpenInputSchema = SessionActivityRefSchema.extend({
  workspaceClient: SessionActivityWorkspaceClientSchema.optional(),
});
export type SessionActivityWorkspaceClient = z.infer<typeof SessionActivityWorkspaceClientSchema>;
export type SessionActivityOpenInput = z.infer<typeof SessionActivityOpenInputSchema>;

const count = z.number().finite().nonnegative();
const timestamp = z.number().int().nonnegative();

const contextCategoryFields = { key: z.string(), tokens: count };
export const SessionActivityContextCategorySchema = z.discriminatedUnion('kind', [
  z.object({
    ...contextCategoryFields,
    kind: z.enum([
      'input',
      'system-prompt',
      'tools',
      'skills',
      'chat-messages',
      'user-messages',
      'model-replies',
      'tool-results',
      'checkpoint-summary',
    ]),
  }),
  z.object({ ...contextCategoryFields, kind: z.literal('client'), label: z.string() }),
]);
export type SessionActivityContextCategory = z.infer<typeof SessionActivityContextCategorySchema>;

export const SessionActivityContextSchema = z.object({
  used: count,
  limit: count.nullable(),
  breakdown: z.array(SessionActivityContextCategorySchema),
});

export const SessionActivityRowSchema = z.object({
  ref: SessionActivityRefSchema,
  client: SessionActivityClientSchema,
  title: z.string(),
  workspacePath: z.string().nullable(),
  workspaceName: z.string().nullable(),
  account: z.string().nullable(),
  accountSource: z.enum(['session', 'last-login']).nullable(),
  updatedAt: timestamp,
  status: SessionActivityStatusSchema,
  currentAction: z.string().nullable(),
  context: SessionActivityContextSchema.nullable(),
  activeSubagents: count.nullable(),
  openAction: SessionActivityOpenActionSchema.nullable(),
});

export const SessionActivityListSchema = z.object({
  sessions: z.array(SessionActivityRowSchema),
});

export const SessionActivityListPageInputSchema = z.object({
  scanId: z.string().uuid().optional(),
  index: z.number().int().nonnegative().default(0),
  cancel: z.boolean().default(false),
});

export const SessionActivityListPageSchema = z.object({
  scanId: z.string().uuid(),
  index: z.number().int().nonnegative(),
  pending: z.boolean(),
  done: z.boolean(),
  watching: z.boolean(),
  initialComplete: z.boolean().optional(),
  asOf: timestamp,
  sessions: z.array(SessionActivityRowSchema),
});

export const SessionActivityToolIdSchema = z.string().min(1).max(96);
export const SessionActivityToolPreviewInputSchema = z.object({
  ref: SessionActivityRefSchema,
  toolId: SessionActivityToolIdSchema,
});
export const SessionActivityToolPreviewSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('available'), text: z.string().max(1600) }),
  z.object({ state: z.literal('unavailable') }),
  z.object({ state: z.literal('sensitive') }),
]);

const SessionActivityToolSchema = z.object({
  id: SessionActivityToolIdSchema.nullable().default(null),
  label: z.string().max(161),
  kind: z.enum(['mcp', 'subagent', 'tool']),
  description: z.string().max(161).nullable().default(null),
  startedAt: z.iso.datetime().nullable().default(null).catch(null),
  completedAt: z.iso.datetime().nullable().default(null).catch(null),
  durationMs: count.nullable().default(null).catch(null),
  outputRecorded: z.boolean().default(false),
});

const executionFields = {
  id: z.string().min(1).max(128),
  occurredAt: timestamp.nullable(),
};

export const SessionActivityExecutionStepSchema = z.discriminatedUnion('kind', [
  z.object({ ...executionFields, kind: z.literal('tool'), tool: SessionActivityToolSchema }),
  z.object({
    ...executionFields,
    kind: z.literal('generation'),
    model: z.string().max(161).nullable(),
    tokensPerSecond: count.nullable(),
    firstTokenMs: count.nullable(),
    output: count,
    failed: z.boolean(),
    timing: z
      .object({
        durationMs: count.nullable(),
        streamingMs: count.nullable(),
        streamingTokensPerSecond: count.nullable(),
        requestTokensPerSecond: count.nullable(),
      })
      .optional(),
  }),
  z.object({ ...executionFields, kind: z.literal('compaction') }),
]);

const timelineCursor = z.object({
  sessionId: SessionActivityRefSchema.shape.id,
  stepId: executionFields.id,
});
export type TimelineCursor = z.infer<typeof timelineCursor>;

export const SessionActivityTimelineSchema = z.object({
  steps: z.array(
    z.object({
      ref: SessionActivityRefSchema,
      agent: z.string().max(160).nullable(),
      step: SessionActivityExecutionStepSchema,
    }),
  ),
  incomplete: z.boolean(),
  nextStep: timelineCursor.optional(),
});

export const SessionActivityStepFilterSchema = z.enum(['tool', 'mcp', 'generation', 'compaction']);
export type SessionActivityStepFilter = z.infer<typeof SessionActivityStepFilterSchema>;

export function matchesSessionActivityStep(
  step: SessionActivityExecutionStep,
  kind?: SessionActivityStepFilter,
): boolean {
  if (!kind) {
    return true;
  }
  if (step.kind === 'tool') {
    return kind === (step.tool.kind === 'mcp' ? 'mcp' : 'tool');
  }
  return step.kind === kind;
}

export const SessionActivityTimelineInputSchema = z.object({
  ref: SessionActivityRefSchema,
  agent: z.union([z.literal('main'), SessionActivityRefSchema.shape.id]).optional(),
  kind: SessionActivityStepFilterSchema.optional(),
  after: timelineCursor.optional(),
});

export const nativeTrafficSessionTitleLimit = 120;

export const NativeTrafficSnapshotSchema = z.object({
  records: z
    .array(
      z.object({
        id: z.string().length(64),
        sessionId: SessionActivityRefSchema.shape.id,
        storage: SessionActivityStorageSchema,
        timestamp: z.number().int().nonnegative().safe(),
        model: z.string().min(1).max(256).nullable(),
        input: count,
        cache: count,
        output: count,
        thinking: count.nullable(),
        duration: count.nullable(),
        status: z.enum(['recorded', 'success', 'error']),
      }),
    )
    .max(100_000),
  sessionTitles: z
    .record(
      SessionActivityRefSchema.shape.id,
      z.string().min(1).max(nativeTrafficSessionTitleLimit),
    )
    .refine((titles) => Object.keys(titles).length <= 100_000)
    .optional(),
  incomplete: z.boolean(),
  asOf: z.number().int().nonnegative().safe(),
});
export type NativeTrafficSnapshot = z.infer<typeof NativeTrafficSnapshotSchema>;

const SessionActivityTurnSchema = z.object({
  number: z.number().int().positive(),
  prompt: z.string().nullable(),
  response: z.string().nullable(),
  account: z.string().nullable(),
  input: count.nullable(),
  output: count.nullable(),
  cache: count.nullable(),
  tokensPerSecond: count.nullable(),
  firstTokenMs: count.nullable(),
  tools: z.array(SessionActivityToolSchema).nullable(),
});

export const SessionActivityStatisticsSchema = z.object({
  usageSource: z.enum(['sqlite', 'transcript', 'mixed']).nullable().optional(),
  turnCount: count,
  stepCount: count,
  requestCount: count,
  toolCount: count,
  totalTokens: count,
  inputTokens: count.optional(),
  cacheReadTokens: count.optional(),
  outputTokens: count.optional(),
  thinkingTokens: count.optional(),
  errorCount: count.optional(),
  cacheHitPercent: count.nullable(),
  latestTps: count.nullable(),
  tps: count.nullable(),
  peakTps: count.nullable(),
  avgTtftMs: count.nullable(),
  modelTimeMs: count.nullable(),
  toolTimeMs: count.nullable(),
});

export const SessionActivityProgressPhaseSchema = z.enum([
  'tool',
  'thinking',
  'streaming',
  'waiting',
  'retrying',
  'background',
  'subagent',
]);

export const SessionActivityRetryReasonSchema = z.enum([
  'eof',
  'timeout',
  'rate-limit',
  'unavailable',
  'region',
  'connection',
]);
export type SessionActivityRetryReason = z.infer<typeof SessionActivityRetryReasonSchema>;

export const SessionActivityProgressStepSchema = z.object({
  id: SessionActivityToolIdSchema,
  label: z.string().min(1).max(161),
  status: z.enum(['complete', 'running', 'recorded']),
  durationMs: count.nullable(),
});

export const SessionActivityModelContextSchema = z.object({
  key: z.string().max(160),
  role: z.enum(['execution', 'planner', '']),
  shortName: z.string().max(160),
  usedTokens: count,
  maxTokens: count.nullable(),
  compactions: count,
  isCurrent: z.boolean(),
});

export const SessionActivitySubagentTotalsSchema = z.object({
  count: count,
  totalTokens: count,
  cacheHitPercent: count.nullable(),
  requestCount: count,
  toolCount: count,
  costUsd: count.nullable(),
});

export const SessionActivityDetailInputSchema = SessionActivityRefSchema.extend({
  beforeTurn: z.number().int().positive().optional(),
});

export const SessionActivityDetailSchema = z.object({
  incomplete: z.boolean().optional(),
  session: SessionActivityRowSchema,
  turns: z.array(SessionActivityTurnSchema),
  nextTurn: z.number().int().positive().optional(),
  liveTool: z
    .object({ label: z.string().max(96), observedAt: timestamp })
    .nullable()
    .optional(),
  overview: z
    .object({
      statistics: SessionActivityStatisticsSchema.nullable(),
      compactions: count.nullable(),
      costUsd: count.nullable().optional(),
      compactedPending: z.boolean().optional(),
      preCompactPercent: count.nullable().optional(),
      modelContexts: z.array(SessionActivityModelContextSchema).optional(),
      contextInput: z.object({ cached: count, newInput: count }).optional(),
      progress: z
        .object({
          elapsedMs: count.nullable(),
          startedAtMs: timestamp.nullable().optional(),
          phaseStartedAtMs: timestamp.nullable().optional(),
          retryCount: count.optional(),
          retryReason: SessionActivityRetryReasonSchema.nullable().optional(),
          checklist: z.object({ completed: count, total: count }).optional(),
          turnInFlight: z.boolean().optional(),
          phase: SessionActivityProgressPhaseSchema.nullable().optional(),
          phaseDetail: z.string().max(161).nullable().optional(),
          toolCount: z.number().int().nonnegative().optional(),
          recentActivity: z.array(SessionActivityProgressStepSchema).max(4).optional(),
          tasks: z.array(
            z.object({
              title: z.string().max(161),
              status: z.enum(['complete', 'running', 'pending']),
            }),
          ),
        })
        .nullable(),
    })
    .nullable()
    .default(null),
  contextAgents: z
    .array(z.object({ id: SessionActivityRefSchema.shape.id, name: z.string() }))
    .default([]),
  subagentMetrics: z
    .array(
      z.object({
        id: SessionActivityRefSchema.shape.id,
        name: z.string().max(161),
        model: z.string().max(160).nullable(),
        status: z.enum(['running', 'completed']).nullable(),
        currentAction: z.string().max(161).optional(),
        context: SessionActivityContextSchema.nullable(),
        compactions: count.nullable(),
        statistics: SessionActivityStatisticsSchema.nullable(),
        costUsd: count.nullable(),
      }),
    )
    .optional(),
  subagentTotals: SessionActivitySubagentTotalsSchema.nullable().optional(),
  subagents: z
    .array(
      z.object({
        id: SessionActivityRefSchema.shape.id.optional(),
        name: z.string(),
        role: z.string().nullable(),
        status: z.enum(['running', 'completed']),
      }),
    )
    .nullable(),
});

export const SessionActivityAgentContextInputSchema = z.object({
  ref: SessionActivityRefSchema,
  agentId: SessionActivityRefSchema.shape.id,
});

export type SessionActivityStorage = z.infer<typeof SessionActivityStorageSchema>;
export type SessionActivityClient = z.infer<typeof SessionActivityClientSchema>;
export type SessionActivityStatus = z.infer<typeof SessionActivityStatusSchema>;
export type SessionActivityRef = z.infer<typeof SessionActivityRefSchema>;
export type SessionActivityRow = z.infer<typeof SessionActivityRowSchema>;
export type SessionActivityList = z.infer<typeof SessionActivityListSchema>;
export type SessionActivityListPageInput = z.infer<typeof SessionActivityListPageInputSchema>;
export type SessionActivityListPage = z.infer<typeof SessionActivityListPageSchema>;
export type SessionActivityDetail = z.infer<typeof SessionActivityDetailSchema>;
export type SessionActivityContext = z.infer<typeof SessionActivityContextSchema>;
export type SessionActivityTool = z.infer<typeof SessionActivityToolSchema>;
export type SessionActivityToolPreview = z.infer<typeof SessionActivityToolPreviewSchema>;
export type SessionActivityExecutionStep = z.infer<typeof SessionActivityExecutionStepSchema>;
export type SessionActivityTimeline = z.infer<typeof SessionActivityTimelineSchema>;
