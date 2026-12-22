import type { SessionActivityContext, SessionActivityDetail } from './contracts';
import { estimateSessionCost } from './session-cost';
import { displayText, projectToolCall } from './session-display';
import { subagentModelLabel } from './session-model';
import { readClientSession } from './session-reader';
import type { TranscriptCursorCache } from './session-sources';

type ReadSession = NonNullable<ReturnType<typeof readClientSession>>;
type AccountForTurn = (startedAt: number | null, completedAt: number | null) => string | null;

export function readClientActivitySummary(
  appDataDir: string,
  id: string,
  includeAgentMetrics = false,
  transcriptCache?: TranscriptCursorCache,
) {
  return projectClientSummary(
    readClientSession(appDataDir, id, 'summary', transcriptCache),
    includeAgentMetrics,
  );
}

export function projectClientSummary(
  loaded: ReadSession | null,
  includeAgentMetrics = false,
): {
  context: SessionActivityContext | null;
  currentAction: string | null;
  lastTool: string | null;
  agentMetrics?: Pick<
    NonNullable<SessionActivityDetail['subagentMetrics']>[number],
    'model' | 'context' | 'compactions' | 'statistics' | 'costUsd'
  >;
} {
  if (!loaded?.progress) {
    return { context: null, currentAction: null, lastTool: null };
  }

  const { contextWindow, progress, turns } = loaded;
  const model = loaded.modelName ?? contextWindow.models.at(-1)?.shortName;
  const lastTool = turns.at(-1)?.toolCalls.at(-1)?.toolName;
  const context =
    contextWindow.usedTokens > 0 || contextWindow.maxTokens !== null
      ? {
          used: contextWindow.usedTokens,
          limit: contextWindow.maxTokens,
          breakdown: contextWindow.categories,
        }
      : null;
  return {
    context,
    ...(includeAgentMetrics && {
      agentMetrics: {
        model: model ? displayText(subagentModelLabel(model), 159) : null,
        context,
        compactions: contextWindow.compactions,
        statistics: loaded.telemetry,
        costUsd: estimateSessionCost(loaded.requests),
      },
    }),
    currentAction: displayText(
      progress.phase === 'tool' ? progress.phaseDetail || progress.current : progress.current,
      160,
    ),
    lastTool: lastTool ? displayText(lastTool, 160) : null,
  };
}

function projectSessionTurns(
  parsed: ReadSession,
  accountForTurn: AccountForTurn | undefined,
  start: number,
  end: number,
): SessionActivityDetail['turns'] {
  return parsed.turns.slice(start, end).map((turn) => {
    const firstRequest = parsed.requests.find(
      ({ stepIndex, ttftMs }) =>
        ttftMs !== null &&
        stepIndex !== null &&
        stepIndex >= turn.stepIndexStart &&
        stepIndex <= turn.stepIndexEnd,
    );
    const hasUsage = turn.newInputTokens + turn.outputTokens + turn.cacheReadTokens > 0;
    return {
      number: turn.turnNumber,
      prompt: turn.prompt === null ? null : displayText(turn.prompt),
      response: displayText(turn.assistantMessages?.join('\n\n') || turn.assistantPreview),
      account: accountForTurn?.(turn.startedAtMs, turn.completedAtMs) ?? null,
      input: hasUsage ? turn.newInputTokens : null,
      output: hasUsage ? turn.outputTokens : null,
      cache: hasUsage ? turn.cacheReadTokens : null,
      tokensPerSecond: turn.tps,
      firstTokenMs: firstRequest?.ttftMs ?? null,
      tools: parsed.progress ? turn.toolCalls.map(projectToolCall) : null,
    };
  });
}

function projectSessionOverview(
  parsed: ReadSession,
  finishedAt: number | null | undefined,
): NonNullable<SessionActivityDetail['overview']> {
  const { compactions, inputTokens, cacheReadTokens } = parsed.contextWindow;
  const progress = parsed.progress;
  const turnInFlight = progress != null && ['running', 'canceling'].includes(progress.status);
  const recordedElapsedMs =
    turnInFlight &&
    progress?.startedAtMs != null &&
    finishedAt != null &&
    finishedAt >= progress.startedAtMs
      ? finishedAt - progress.startedAtMs
      : null;
  return {
    statistics: parsed.telemetry,
    compactions,
    costUsd: estimateSessionCost(parsed.requests),
    compactedPending: parsed.contextWindow.compactedPending,
    preCompactPercent: parsed.contextWindow.preCompactPercent,
    modelContexts:
      parsed.contextWindow.hasOrchestrator && parsed.contextWindow.models.length > 1
        ? parsed.contextWindow.models
        : [],
    ...(inputTokens !== undefined &&
    cacheReadTokens !== undefined &&
    inputTokens + cacheReadTokens > 0
      ? { contextInput: { cached: cacheReadTokens, newInput: inputTokens } }
      : {}),
    progress: progress
      ? {
          elapsedMs: recordedElapsedMs ?? progress.elapsedMs,
          startedAtMs: progress.startedAtMs,
          phaseStartedAtMs:
            progress.phaseElapsedMs === null
              ? null
              : progress.startedAtMs === null || progress.elapsedMs === null
                ? null
                : Math.max(
                    0,
                    Math.round(progress.startedAtMs + progress.elapsedMs - progress.phaseElapsedMs),
                  ),
          retryCount: progress.retryCount,
          retryReason: progress.retryReason,
          ...(progress.total > 0 && !progress.stale
            ? { checklist: { completed: progress.completed, total: progress.total } }
            : {}),
          turnInFlight: turnInFlight && recordedElapsedMs === null,
          phase: progress.phase,
          phaseDetail: displayText(progress.phaseDetail, 160),
          toolCount: progress.toolCount,
          recentActivity: progress.recentActivity.flatMap((step) => {
            const label = displayText(step.label, 160);
            return label ? [{ ...step, label }] : [];
          }),
          tasks: (progress.stale ? [] : progress.tasks).flatMap(({ title, status }) => {
            const label = displayText(title, 160);
            return label ? [{ title: label, status }] : [];
          }),
        }
      : null,
  };
}

export function readClientActivityDetail(
  appDataDir: string,
  id: string,
  accountForTurn?: AccountForTurn,
  finishedAt?: number | null,
  transcriptCache?: TranscriptCursorCache,
) {
  return projectClientDetail(
    readClientSession(appDataDir, id, 'detail', transcriptCache),
    accountForTurn,
    finishedAt,
  );
}

export function projectClientDetail(
  parsed: ReadSession | null,
  accountForTurn?: AccountForTurn,
  finishedAt?: number | null,
  beforeTurn?: number,
): Pick<SessionActivityDetail, 'turns' | 'overview' | 'incomplete' | 'nextTurn'> {
  if (!parsed) {
    return { turns: [], overview: null };
  }
  const end =
    beforeTurn === undefined ? parsed.turns.length : Math.min(parsed.turns.length, beforeTurn - 1);
  const start = Math.max(0, end - 10);
  return {
    turns: projectSessionTurns(parsed, accountForTurn, start, end),
    ...(start > 0 && { nextTurn: start + 1 }),
    ...(parsed.incomplete && { incomplete: true }),
    overview: projectSessionOverview(parsed, finishedAt),
  };
}
