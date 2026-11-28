import type { ConversationDatabase, GenerationRecord } from '../storage/conversation-database';

export interface RequestSpeed {
  durationMs: number | null;
  tpsDurationMs: number | null;
  tps: number | null;
  wholeTps: number | null;
  tpsMode: 'stream' | 'whole' | null;
  isStreamed: boolean;
}

export function resolveRequestSpeed({
  outputTokens = 0,
  ttftMs,
  streamingMs,
  durationMs,
}: {
  outputTokens?: number;
  ttftMs?: number | null;
  streamingMs?: number | null;
  durationMs?: number | null;
} = {}): RequestSpeed {
  const total = durationMs ?? (ttftMs != null && streamingMs != null ? ttftMs + streamingMs : null);
  const output = Number.isFinite(outputTokens) ? outputTokens : 0;
  const streamTail =
    total !== null &&
    total > 0 &&
    streamingMs != null &&
    streamingMs < 1500 &&
    streamingMs / total < 0.06 &&
    output >= 500;
  const isStreamed = streamingMs != null && streamingMs >= 500 && output >= 20 && !streamTail;
  const speedWindow = isStreamed ? streamingMs : total;
  const perSecond = (elapsed: number | null) =>
    elapsed !== null && elapsed > 0 ? Number(((output * 1000) / elapsed).toFixed(1)) : null;
  const tps = perSecond(speedWindow);
  return {
    durationMs: total,
    tpsDurationMs: speedWindow,
    tps,
    wholeTps: perSecond(total),
    tpsMode: tps === null ? null : isStreamed ? 'stream' : 'whole',
    isStreamed,
  };
}

export interface GenerationEvent extends Omit<RequestSpeed, 'isStreamed'> {
  stepIndex: number | null;
  id: string;
  conversationId: string;
  timestampMs: number | null;
  model: string;
  role: GenerationRecord['role'];
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  cacheHitPercent: number | null;
  thinkingTokens: number;
  reportedThinkingTokens: number | null;
  responseTokens: number;
  ttftMs: number | null;
  streamingMs: number | null;
  error: string;
  status: 'error' | 'success' | 'recorded';
  retries: number;
  retryErrors: string[];
}

function deriveRole(
  record: GenerationRecord,
  executionModel: number | null,
): GenerationRecord['role'] {
  if (record.role || !executionModel || !record.modelEnum) {
    return record.role;
  }
  return executionModel === record.modelEnum ? 'execution' : 'planner';
}

export function projectGenerationEvents(
  database: ConversationDatabase | null,
  conversationId: string,
): GenerationEvent[] {
  if (!database) {
    return [];
  }
  const eligible = database.generations.filter(
    ({ modelName, error, outputTokens }) => modelName || error || outputTokens,
  );
  const executionModel =
    eligible.find((generation) => generation.executionModelEnum)?.executionModelEnum ?? null;
  return eligible.map((record) => {
    let timestampMs: number | null = null;
    let stepIndex: number | null = null;
    for (const index of record.stepIndices) {
      const created = database.times.get(index)?.createdMs;
      if (
        created != null &&
        Number.isFinite(created) &&
        (timestampMs === null || created < timestampMs)
      ) {
        timestampMs = created;
      }
      if (Number.isInteger(index) && (stepIndex === null || index < stepIndex)) {
        stepIndex = index;
      }
    }
    const { inputTokens, outputTokens, cacheReadTokens, ttftMs, streamingMs } = record;
    const totalInput = inputTokens + cacheReadTokens;
    const speed = resolveRequestSpeed({ outputTokens, ttftMs, streamingMs });
    return {
      stepIndex,
      id:
        record.requestId ||
        `${record.executionId}:${record.index}:${timestampMs}:${record.modelName}`,
      conversationId,
      timestampMs,
      model: record.modelName,
      role: deriveRole(record, executionModel),
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheHitPercent:
        totalInput > 0 ? Number(((cacheReadTokens / totalInput) * 100).toFixed(1)) : null,
      thinkingTokens: record.thinkingTokens,
      reportedThinkingTokens: record.reportedThinkingTokens,
      responseTokens: record.responseTokens,
      ttftMs,
      streamingMs,
      durationMs: speed.durationMs,
      tpsDurationMs: speed.tpsDurationMs,
      tps: speed.tps,
      wholeTps: speed.wholeTps,
      tpsMode: speed.tpsMode,
      error: record.error,
      status: record.error ? 'error' : outputTokens > 0 ? 'success' : 'recorded',
      retries: record.retries,
      retryErrors: record.retryErrors,
    };
  });
}
