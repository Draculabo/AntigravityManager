import type { ConversationDatabase, GenerationRecord } from '../storage/conversation-database';
import { readUserRequest } from '../storage/transcript-envelope';
import type { TranscriptStep } from '../storage/transcript-reader';
import { projectSessionContext } from './context-projection';
import { projectGenerationEvents } from './generation-requests';
import {
  projectSessionProgress,
  type ChecklistSource,
  type ProgressTurn,
} from './progress-projection';
import {
  addUsage,
  emptyUsage,
  projectStatistics,
  speedForTurn,
  totalTokens,
  type TokenUsage,
} from './session-statistics';
import { projectToolCalls, type ProjectedToolCall } from './tool-projection';
import { elapsedMilliseconds, parseTimestamp } from './transcript-timing';

interface SessionProjectionInput {
  database: ConversationDatabase | null;
  checklist: ChecklistSource | null;
  transcriptSteps: readonly TranscriptStep[];
  includeMetadata?: boolean;
  includeAssistantText?: boolean;
  includeTimeline?: boolean;
  now?: number;
}

interface Turn extends ProgressTurn {
  turnNumber: number;
  stepIndexEnd: number;
  prompt: string | null;
  assistantPreview: string;
  assistantMessages?: string[];
  toolCalls: ProjectedToolCall[];
  usage: TokenUsage;
}

const completingSteps = new Set(['PLANNER_RESPONSE', 'GENERIC', 'ERROR_MESSAGE']);

function startTurn(
  turns: Turn[],
  step: TranscriptStep,
  startedAtMs: number | null,
  includeAssistantText: boolean,
): Turn {
  const previous = turns.at(-1);
  if (previous?.status === 'running') {
    previous.status = 'stopped';
  }
  const turn: Turn = {
    turnNumber: turns.length + 1,
    stepIndexStart: step.step_index,
    stepIndexEnd: step.step_index,
    startedAtMs,
    completedAtMs: null,
    prompt: readUserRequest(step.content ?? '', 'message'),
    status: 'running',
    assistantPreview: '',
    toolCalls: [],
    usage: emptyUsage(),
    ...(includeAssistantText && { assistantMessages: [] }),
  };
  turns.push(turn);
  return turn;
}

function applyPlannerResponse(turn: Turn, step: TranscriptStep, usage: TokenUsage): void {
  addUsage(turn.usage, usage);
  turn.status = step.tool_calls.length === 0 && step.content ? 'complete' : 'running';
  if (step.content) {
    turn.assistantPreview = step.content.slice(0, 240);
    turn.assistantMessages?.push(step.content);
  }
}

function collectTranscript(
  steps: readonly TranscriptStep[],
  database: ConversationDatabase | null,
  includeAssistantText: boolean,
) {
  const turns: Turn[] = [];
  const totals = emptyUsage();
  let latest = emptyUsage();
  let chosenModel: string | null = null;
  let orphanTools = 0;
  let errorSteps = 0;
  const toolIntervals: [number, number][] = [];
  const transcriptTiming: { modelTimeMs: number; firstTokens: number[] } = {
    modelTimeMs: 0,
    firstTokens: [],
  };
  let turn: Turn | undefined;

  for (const [position, step] of steps.entries()) {
    const index = step.step_index;
    const timing = database?.times.get(index);
    const timestamp = timing?.createdMs ?? parseTimestamp(step.created_at);
    const end = timing?.completedMs ?? timing?.finishedMs;

    if (step.type === 'USER_INPUT' || step.type === 'PLANNER_RESPONSE') {
      chosenModel = step.model ?? chosenModel;
    }
    if (step.type === 'USER_INPUT') {
      turn = startTurn(turns, step, timestamp, includeAssistantText);
      continue;
    }

    if (turn) {
      turn.stepIndexEnd = index;
      if (completingSteps.has(step.type) && end != null && end > (turn.completedAtMs ?? 0)) {
        turn.completedAtMs = end;
      }
    }
    if (step.type === 'ERROR_MESSAGE') {
      errorSteps += 1;
      if (turn) {
        turn.status = 'error';
      }
    }
    if (step.type !== 'PLANNER_RESPONSE') {
      continue;
    }

    const usage = {
      inputTokens: step.input_tokens,
      cacheReadTokens: step.cache_read_tokens,
      outputTokens: step.output_tokens,
    };
    addUsage(totals, usage);
    if (totalTokens(usage) > 0) {
      latest = usage;
    }
    const duration = elapsedMilliseconds(timestamp, timing?.finishedMs ?? timing?.completedMs);
    if (duration !== null && usage.outputTokens > 0) {
      transcriptTiming.modelTimeMs += duration;
      const ttft = elapsedMilliseconds(timestamp, timing?.viewableMs);
      if (ttft !== null) {
        transcriptTiming.firstTokens.push(ttft);
      }
    }
    if (turn) {
      applyPlannerResponse(turn, step, usage);
    }
    for (const result of projectToolCalls(steps, position, database)) {
      if (result.start !== null && result.end !== null && result.tool.durationMs !== null) {
        toolIntervals.push([result.start, result.end]);
      }
      if (turn) {
        turn.toolCalls.push(result.tool);
        if (result.end !== null && result.end > (turn.completedAtMs ?? 0)) {
          turn.completedAtMs = result.end;
        }
      } else {
        orphanTools += 1;
      }
    }
  }
  return {
    turns,
    totals,
    latest,
    chosenModel,
    orphanTools,
    errorSteps,
    toolIntervals,
    transcriptTiming,
  };
}

function indexGenerationOwners(turns: readonly Turn[], records: readonly GenerationRecord[]) {
  function turnAt(index: number): number {
    let lo = 0;
    let hi = turns.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (turns[mid].stepIndexEnd < index) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const turn = turns[lo];
    return turn && turn.stepIndexStart <= index ? lo : -1;
  }

  const byTurn = new Map<number, GenerationRecord[]>();
  for (const record of records) {
    let owner = Infinity;
    for (const index of record.stepIndices) {
      const candidate = turnAt(index);
      if (candidate >= 0) {
        owner = Math.min(owner, candidate);
      }
    }
    if (Number.isFinite(owner)) {
      const rows = byTurn.get(owner) ?? [];
      rows.push(record);
      byTurn.set(owner, rows);
    }
  }
  return byTurn;
}

export function projectSession(
  conversationId: string,
  {
    database,
    checklist,
    transcriptSteps,
    includeMetadata = true,
    includeAssistantText = false,
    includeTimeline = false,
    now = Date.now(),
  }: SessionProjectionInput,
) {
  const transcript = collectTranscript(transcriptSteps, database, includeAssistantText);
  const records = database?.generations ?? [];
  const byTurn = indexGenerationOwners(transcript.turns, records);
  const pendingUsage = emptyUsage();
  const allMapped =
    [...byTurn.values()].reduce((sum, rows) => sum + rows.length, 0) === records.length;
  const turns = transcript.turns.map(({ usage, ...turn }, index) => {
    const calls = byTurn.get(index) ?? [];
    const recorded = emptyUsage();
    for (const row of calls) {
      addUsage(recorded, row);
    }
    const selected = totalTokens(recorded) > 0 ? recorded : usage;
    if (allMapped && selected === usage) {
      addUsage(pendingUsage, usage);
    }
    return {
      ...turn,
      cacheReadTokens: selected.cacheReadTokens,
      newInputTokens: selected.inputTokens,
      outputTokens: selected.outputTokens,
      tps: speedForTurn(calls),
    };
  });
  const requests = projectGenerationEvents(database, conversationId);
  const { contextWindow, latestModel } = projectSessionContext(database, transcript.latest);
  return {
    conversationId,
    modelName: latestModel?.trim() || transcript.chosenModel,
    contextWindow,
    telemetry: projectStatistics({
      records,
      requests,
      transcriptUsage: transcript.totals,
      pendingUsage,
      turnCount: turns.length,
      stepCount: transcriptSteps.length,
      toolCount: turns.reduce(
        (total, turn) => total + turn.toolCalls.length,
        transcript.orphanTools,
      ),
      errorSteps: transcript.errorSteps,
      toolIntervals: transcript.toolIntervals,
      transcriptTiming: transcript.transcriptTiming,
    }),
    turns,
    requests,
    ...(includeTimeline && {
      checkpoints:
        database?.checkpointSteps.map((stepIndex) => ({
          stepIndex,
          timestampMs: database.times.get(stepIndex)?.createdMs ?? null,
        })) ?? [],
    }),
    progress: includeMetadata
      ? projectSessionProgress(checklist, transcriptSteps, turns.at(-1), database, now)
      : null,
  };
}
