import { z } from 'zod';
import {
  SessionActivityContextCategorySchema,
  SessionActivityModelContextSchema,
  SessionActivityProgressPhaseSchema,
  SessionActivityProgressStepSchema,
  SessionActivityRetryReasonSchema,
  SessionActivityStatisticsSchema,
} from './contracts';
import { projectSession } from './projection/session-projection';
import { readSessionSources, type TranscriptCursorCache } from './session-sources';
import { sessionTimestamp } from './session-timestamp';

const count = z.number().finite().nonnegative();

const readerToolCallSchema = z.object({
  id: z.string().max(96),
  toolName: z.string(),
  groupKey: z.string(),
  itemLabel: z.string(),
  detailTitle: z.unknown(),
  startedAtIso: z.iso.datetime().nullable(),
  completedAtIso: z.iso.datetime().nullable(),
  durationMs: count.nullable(),
  outputPreview: z.string(),
});
const readerTurnSchema = z.object({
  turnNumber: z.number().int().positive(),
  stepIndexStart: z.number().int().nonnegative(),
  stepIndexEnd: z.number().int().nonnegative(),
  startedAtMs: sessionTimestamp,
  completedAtMs: sessionTimestamp,
  prompt: z.string().nullable(),
  assistantPreview: z.string(),
  assistantMessages: z.array(z.string()).optional(),
  newInputTokens: count,
  outputTokens: count,
  cacheReadTokens: count,
  tps: count.nullable(),
  toolCalls: z.array(readerToolCallSchema),
});
const readerSessionSchema = z.object({
  conversationId: z.string(),
  incomplete: z.boolean(),
  modelName: z.string().nullable(),
  contextWindow: z.object({
    usedTokens: count,
    maxTokens: count.nullable(),
    categories: z.array(SessionActivityContextCategorySchema),
    compactions: count.nullable().catch(null),
    compactedPending: z.boolean().catch(false),
    preCompactPercent: count.nullable().catch(null),
    hasOrchestrator: z.boolean().catch(false),
    models: z.array(SessionActivityModelContextSchema).catch([]),
    inputTokens: count.optional(),
    cacheReadTokens: count.optional(),
  }),
  progress: z
    .object({
      current: z.string(),
      phase: SessionActivityProgressPhaseSchema.nullable().catch(null),
      phaseDetail: z.string().catch(''),
      status: z.string().catch('idle'),
      startedAtMs: sessionTimestamp,
      phaseElapsedMs: count.nullable().catch(null),
      retryCount: count.catch(0),
      retryReason: SessionActivityRetryReasonSchema.nullable().catch(null),
      completed: count.catch(0),
      total: count.catch(0),
      stale: z.boolean().catch(false),
      toolCount: z.number().int().nonnegative().catch(0),
      recentActivity: z
        .array(SessionActivityProgressStepSchema.extend({ label: z.string() }))
        .max(4)
        .catch([]),
      elapsedMs: count.nullable().catch(null),
      tasks: z
        .array(
          z.object({
            title: z.string(),
            status: z.enum(['complete', 'running', 'pending']),
          }),
        )
        .catch([]),
    })
    .nullable(),
  telemetry: SessionActivityStatisticsSchema.nullable().catch(null),
  turns: z.array(readerTurnSchema),
  requests: z.array(
    z.object({
      stepIndex: z.number().int().nullable(),
      timestampMs: sessionTimestamp,
      model: z.string(),
      role: z.string().optional(),
      inputTokens: count,
      cacheReadTokens: count,
      ttftMs: count.nullable(),
      tps: count.nullable(),
      streamingMs: count.nullish(),
      durationMs: count.nullish(),
      wholeTps: count.nullish(),
      tpsMode: z.enum(['stream', 'whole']).nullish(),
      outputTokens: count,
      status: z.enum(['recorded', 'success', 'error']),
    }),
  ),
  checkpoints: z
    .array(z.object({ stepIndex: z.number().int(), timestampMs: sessionTimestamp }))
    .optional(),
});

export type SessionReaderToolCall = z.output<typeof readerToolCallSchema>;

export function readClientSession(
  appDataDir: string,
  id: string,
  mode: 'summary' | 'detail' | 'timeline',
  transcriptCache?: TranscriptCursorCache,
) {
  try {
    const source = readSessionSources(appDataDir, id, mode === 'summary', transcriptCache);
    if (!source) {
      return null;
    }

    const result = readerSessionSchema.safeParse({
      incomplete: source.incomplete,
      ...projectSession(id, {
        ...source,
        includeAssistantText: mode === 'detail',
        includeTimeline: mode === 'timeline',
      }),
    });
    if (!result.success || result.data.conversationId !== id) {
      return null;
    }
    return result.data;
  } catch {
    return null;
  }
}
