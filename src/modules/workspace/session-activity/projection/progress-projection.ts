import type { SessionActivityRetryReason } from '../contracts';
import type { ConversationDatabase } from '../storage/conversation-database';
import type { TranscriptStep } from '../storage/transcript-reader';
import { stringArgument, type ProjectedToolCall } from './tool-projection';
import { parseTimestamp } from './transcript-timing';

export interface ProgressTurn {
  stepIndexStart: number;
  startedAtMs: number | null;
  completedAtMs: number | null;
  status: 'running' | 'complete' | 'error' | 'stopped';
  toolCalls: readonly ProjectedToolCall[];
}

type Task = { title: string; status: 'complete' | 'running' | 'pending' };
export type ChecklistSource = { markdown: string; updatedAtMs: number };
type Phase = 'tool' | 'thinking' | 'streaming' | 'retrying';

const retryReasons: {
  matches: readonly string[];
  words?: readonly string[];
  reason: SessionActivityRetryReason;
}[] = [
  {
    matches: ['connection reset', 'broken pipe'],
    words: ['eof'],
    reason: 'eof',
  },
  {
    matches: ['context deadline exceeded', 'timeout', 'timed out', 'timedout'],
    reason: 'timeout',
  },
  {
    matches: ['resource_exhausted', 'rate limit', 'ratelimit', 'too many requests', 'quota'],
    words: ['429'],
    reason: 'rate-limit',
  },
  {
    matches: ['unavailable', 'overloaded', 'capacity', 'high demand'],
    words: ['502', '503', '504'],
    reason: 'unavailable',
  },
  {
    matches: ['region', 'location', 'country', 'not available in your', 'unsupported'],
    words: ['403'],
    reason: 'region',
  },
  {
    matches: ['econnrefused', 'proxy', 'tls', 'handshake', 'dns', 'no such host', 'network'],
    reason: 'connection',
  },
];

function mentionsWord(text: string, word: string): boolean {
  const wordCharacters = 'abcdefghijklmnopqrstuvwxyz0123456789_';
  let start = text.indexOf(word);
  while (start >= 0) {
    const before = text[start - 1];
    const after = text[start + word.length];
    if (
      (!before || !wordCharacters.includes(before)) &&
      (!after || !wordCharacters.includes(after))
    ) {
      return true;
    }
    start = text.indexOf(word, start + word.length);
  }
  return false;
}

function classifyRetryReason(message: string): SessionActivityRetryReason | null {
  const trimmed = message.trim();
  if (!trimmed) {
    return null;
  }
  let text = '';
  for (const character of trimmed) {
    if (character.trim()) {
      text += character;
    } else if (!text.endsWith(' ')) {
      text += ' ';
    }
  }
  const lower = text.toLowerCase();
  const match = retryReasons.find(
    ({ matches, words }) =>
      matches.some((fragment) => lower.includes(fragment)) ||
      words?.some((word) => mentionsWord(lower, word)),
  );
  return match?.reason ?? null;
}

const taskStatuses = new Map<string, Task['status']>([
  [' ', 'pending'],
  ['x', 'complete'],
  ['X', 'complete'],
  ['/', 'running'],
  ['-', 'running'],
]);

function parseChecklist(markdown: string): Task[] {
  const rows: { task: Task; depth: number }[] = [];
  for (const line of markdown.split('\n')) {
    const content = line.endsWith('\r') ? line.slice(0, -1) : line;
    const item = content.trimStart();
    if (item.length < 7 || !'-*+'.includes(item[0]) || item[1].trim()) {
      continue;
    }
    const checkbox = item.slice(1).trimStart();
    if (checkbox.length < 5 || checkbox[0] !== '[' || checkbox[2] !== ']' || checkbox[3].trim()) {
      continue;
    }
    const status = taskStatuses.get(checkbox[1]);
    if (status === undefined) {
      continue;
    }
    rows.push({
      task: { title: checkbox.slice(4).replaceAll('**', '').replaceAll('`', '').trim(), status },
      depth: content.length - item.length,
    });
  }
  return rows
    .filter(({ depth }, index) => (rows[index + 1]?.depth ?? 0) <= depth)
    .map(({ task }) => task);
}

function duration(now: number, since: number | null | undefined): number | null {
  return since == null ? null : Math.max(0, now - since);
}

function recentSteps(turn: ProgressTurn | undefined) {
  return (turn?.toolCalls ?? []).slice(-4).map((call) => {
    const start = parseTimestamp(call.startedAtIso);
    const status =
      call.completedAtIso !== null
        ? 'complete'
        : turn?.status === 'running' && start !== null
          ? 'running'
          : 'recorded';
    return {
      start,
      state: { id: call.id, label: call.itemLabel, status, durationMs: call.durationMs },
    };
  });
}

function runningPhase(
  turn: ProgressTurn,
  steps: readonly TranscriptStep[],
  database: ConversationDatabase | null,
  active: ReturnType<typeof recentSteps>[number] | undefined,
  now: number,
): {
  phase: Phase;
  phaseDetail: string;
  phaseElapsedMs: number | null;
  retryCount: number;
  retryReason: SessionActivityRetryReason | null;
} {
  const turnSteps = steps.filter(({ step_index }) => step_index >= turn.stepIndexStart);
  const lastStep = turnSteps.at(-1);
  const lastTiming = lastStep ? database?.times.get(lastStep.step_index) : undefined;
  const lastRequest = database?.generations.findLast((event) =>
    event.stepIndices.some((index) => index >= turn.stepIndexStart),
  );
  const outputAfterRequest =
    lastStep?.type === 'PLANNER_RESPONSE' &&
    Boolean(lastStep.content) &&
    lastStep.step_index >
      (lastRequest?.stepIndices.reduce((max, step) => Math.max(max, step), -1) ?? -1);
  const requestFailed =
    !outputAfterRequest &&
    lastRequest &&
    (lastRequest.retries > 0 || lastRequest.retryErrors.length > 0 || lastRequest.error);
  const retry = lastStep?.type === 'ERROR_MESSAGE' || requestFailed;
  if (active) {
    return {
      phase: 'tool',
      phaseDetail: active.state.label,
      phaseElapsedMs: duration(now, active.start),
      retryCount: 0,
      retryReason: null,
    };
  }
  if (retry) {
    const errors = turnSteps.filter(({ type }) => type === 'ERROR_MESSAGE');
    const recorded = (lastRequest?.retryErrors ?? []).filter(Boolean);
    const message =
      (lastStep?.type === 'ERROR_MESSAGE' ? lastStep.content : null) ||
      recorded.at(-1) ||
      lastRequest?.error ||
      errors.at(-1)?.content ||
      '';
    return {
      phase: 'retrying',
      phaseDetail: '',
      phaseElapsedMs: duration(
        now,
        lastTiming?.createdMs ?? parseTimestamp(lastStep?.created_at) ?? turn.startedAtMs,
      ),
      retryCount: Math.max(errors.length, lastRequest?.retries ?? 0, recorded.length, 1),
      retryReason: classifyRetryReason(message),
    };
  }
  if (
    lastStep?.type === 'PLANNER_RESPONSE' &&
    lastStep.tool_calls.length === 0 &&
    (lastTiming?.viewableMs != null || Boolean(lastStep.content)) &&
    lastTiming?.finishedMs == null
  ) {
    return {
      phase: 'streaming',
      phaseDetail: '',
      phaseElapsedMs: duration(
        now,
        lastTiming?.viewableMs ?? lastTiming?.createdMs ?? turn.startedAtMs,
      ),
      retryCount: 0,
      retryReason: null,
    };
  }
  const toolEnd = turn.toolCalls.findLast((tool) => tool.completedAtIso !== null)?.completedAtIso;
  const lastObserved = [
    turn.startedAtMs,
    parseTimestamp(toolEnd),
    lastTiming?.completedMs ??
      lastTiming?.finishedMs ??
      lastTiming?.createdMs ??
      parseTimestamp(lastStep?.created_at),
  ].reduce<number | null>(
    (latest, instant) => (instant == null ? latest : Math.max(latest ?? instant, instant)),
    null,
  );
  return {
    phase: 'thinking',
    phaseDetail: '',
    phaseElapsedMs: duration(now, lastObserved),
    retryCount: 0,
    retryReason: null,
  };
}

export function projectSessionProgress(
  checklist: ChecklistSource | null,
  steps: readonly TranscriptStep[],
  turn: ProgressTurn | undefined,
  database: ConversationDatabase | null,
  now: number,
) {
  const tasks = checklist ? parseChecklist(checklist.markdown) : [];
  const updatedAtMs = checklist?.updatedAtMs;
  const recent = recentSteps(turn);
  const active = recent.find(({ state }) => state.status === 'running');
  const taskBoundary =
    turn &&
    steps
      .filter(({ step_index }) => step_index >= turn.stepIndexStart)
      .flatMap(({ tool_calls }) => tool_calls)
      .findLast(({ name }) => name.endsWith('task_boundary'));
  const status = turn?.status ?? 'idle';
  const phase =
    status === 'running' && turn ? runningPhase(turn, steps, database, active, now) : null;
  const end = status === 'running' ? now : turn?.completedAtMs;
  const start = turn?.startedAtMs ?? null;
  return {
    tasks,
    completed: tasks.filter(({ status }) => status === 'complete').length,
    total: tasks.length,
    current:
      (taskBoundary && stringArgument(taskBoundary.args, 'TaskStatus')) ||
      active?.state.label ||
      '',
    status,
    startedAtMs: start,
    toolCount: turn?.toolCalls.length ?? 0,
    recentActivity: recent.map(({ state }) => state),
    elapsedMs: end == null ? null : duration(end, start),
    phase: phase?.phase ?? null,
    phaseDetail: phase?.phaseDetail ?? '',
    phaseElapsedMs: phase?.phaseElapsedMs ?? null,
    retryCount: phase?.retryCount ?? 0,
    retryReason: phase?.retryReason ?? null,
    stale: Boolean(start && updatedAtMs && updatedAtMs < start),
  };
}
