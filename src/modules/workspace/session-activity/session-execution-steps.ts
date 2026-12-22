import type { SessionActivityExecutionStep } from './contracts';
import { displayText, projectToolCall } from './session-display';
import { readClientSession } from './session-reader';
import { sessionTimestamp } from './session-timestamp';

export function readClientActivityTimeline(appDataDir: string, id: string) {
  const parsed = readClientSession(appDataDir, id, 'timeline');
  if (!parsed) {
    return null;
  }
  const steps: SessionActivityExecutionStep[] = [];
  for (const turn of parsed.turns) {
    for (const [index, call] of turn.toolCalls.entries()) {
      const tool = projectToolCall(call);
      const date = tool.startedAt ?? tool.completedAt;
      steps.push({
        id: `tool:${turn.turnNumber}:${index}`,
        kind: 'tool',
        occurredAt: sessionTimestamp.parse(date === null ? null : Date.parse(date)),
        tool,
      });
    }
  }
  for (const [index, request] of parsed.requests.entries()) {
    steps.push({
      id: `generation:${index}`,
      kind: 'generation',
      occurredAt: request.timestampMs,
      model: displayText(request.model, 160),
      tokensPerSecond: request.tps,
      firstTokenMs: request.ttftMs,
      output: request.outputTokens,
      failed: request.status === 'error',
      timing: {
        durationMs: request.durationMs ?? null,
        streamingMs: request.streamingMs ?? null,
        streamingTokensPerSecond: request.tpsMode === 'stream' ? request.tps : null,
        requestTokensPerSecond: request.wholeTps ?? null,
      },
    });
  }
  for (const checkpoint of parsed.checkpoints ?? []) {
    steps.push({
      id: `compaction:${checkpoint.stepIndex}`,
      kind: 'compaction',
      occurredAt: checkpoint.timestampMs,
    });
  }
  return { steps, incomplete: parsed.incomplete };
}
