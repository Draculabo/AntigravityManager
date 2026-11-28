import { isAbsolute } from 'node:path';
import { z } from 'zod';
import {
  accountObservationLimit,
  liveAccountEmail,
  liveConversationId,
  liveSnapshotFilename,
  liveSubagentStatus,
  liveTimestamp,
  liveToolAction,
  subagentLimit,
  type LiveSnapshot,
} from './snapshot';

export const recorderEvent = z.enum([
  'SessionStart',
  'PreInvocation',
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'statusLine',
]);
type RecorderEvent = z.infer<typeof recorderEvent>;

function wireText(length: number) {
  return z
    .string()
    .max(length)
    .refine((value) => !Array.from(value).some((character) => character.charCodeAt(0) < 32))
    .trim();
}

const pathText = wireText(1024).optional().catch(undefined);
const identity = wireText(36).toLowerCase().pipe(liveConversationId);
const toolName = wireText(96).pipe(liveToolAction);
const statusAgent = z.object({
  name: wireText(96).pipe(z.string().min(1)),
  role: wireText(96)
    .nullish()
    .catch(null)
    .transform((value) => value || null),
  status: liveSubagentStatus,
});
const statusWire = z.object({
  conversation_id: z.string().optional().catch(undefined),
  session_id: z.string().optional().catch(undefined),
  workspace: z.object({ project_dir: pathText, current_dir: pathText }).optional().catch(undefined),
  cwd: pathText,
  email: wireText(254).toLowerCase().pipe(liveAccountEmail).optional().catch(undefined),
  tool_confirmation_pending: z.boolean().optional().catch(undefined),
  agent_state: z.enum(['idle', 'working', 'tool_use']).optional().catch(undefined),
  task_count: liveTimestamp.optional().catch(undefined),
  subagents: z.array(z.unknown()).optional().catch(undefined),
  context_window: z
    .object({
      context_window_size: liveTimestamp.positive(),
      used_percentage: z.number().finite().nonnegative(),
    })
    .optional()
    .catch(undefined),
});
const hookWire = z.object({
  conversationId: identity,
  transcriptPath: pathText,
  workspacePaths: z.array(z.unknown()).optional().catch(undefined),
  fullyIdle: z.boolean().optional().catch(undefined),
  toolCall: z.object({ name: toolName }).optional().catch(undefined),
});

type Lifecycle = Pick<LiveSnapshot, 'state' | 'action'>;
type CaptureBase = Pick<LiveSnapshot, 'conversationId' | 'workspacePath'>;
type HookCapture = CaptureBase & {
  channel: 'hook';
  storage: LiveSnapshot['storage'];
  lifecycle: Lifecycle;
};
type StatusCapture = CaptureBase & {
  channel: 'status';
  storage: 'cli';
  lifecycle: Lifecycle | { state: 'idle'; action: null };
  email: string | undefined;
  subagents: LiveSnapshot['subagents'];
  context: LiveSnapshot['context'];
};
type Capture = HookCapture | StatusCapture;

const hookStorage = new Map<string, NonNullable<LiveSnapshot['storage']>>([
  ['antigravity', 'app'],
  ['antigravity-cli', 'cli'],
  ['antigravity-ide', 'ide'],
]);
const neutral: Lifecycle = { state: null, action: null };

function hookLifecycle(
  event: Exclude<RecorderEvent, 'statusLine'>,
  hook: z.infer<typeof hookWire>,
) {
  switch (event) {
    case 'SessionStart':
      return neutral;
    case 'PreInvocation':
      return { state: 'running', action: 'model' } as const;
    case 'PreToolUse':
      return { state: 'running', action: hook.toolCall?.name ?? 'tool' } as const;
    case 'PostToolUse':
      return { state: 'running', action: 'background' } as const;
    case 'Stop':
      if (hook.fullyIdle === undefined) {
        return null;
      }
      return hook.fullyIdle
        ? ({ state: 'completed', action: null } as const)
        : ({ state: 'running', action: 'background' } as const);
  }
}

function statusLifecycle(
  payload: z.infer<typeof statusWire>,
  subagents: LiveSnapshot['subagents'],
): StatusCapture['lifecycle'] {
  if (payload.tool_confirmation_pending) {
    return { state: 'waiting', action: null };
  }
  if (payload.agent_state === 'working') {
    return { state: 'running', action: 'model' };
  }
  if (payload.agent_state === 'tool_use') {
    return { state: 'running', action: 'tool' };
  }
  if ((payload.task_count ?? 0) > 0 || subagents?.some(({ status }) => status === 'running')) {
    return { state: 'running', action: 'background' };
  }
  return payload.agent_state === 'idle' ? { state: 'idle', action: null } : neutral;
}

function absoluteWorkspace(value?: string): string | null {
  return value && isAbsolute(value) ? value : null;
}

function tokenContext(window: z.infer<typeof statusWire>['context_window']) {
  if (!window) {
    return null;
  }
  const limit = window.context_window_size;
  const used = Math.round(limit * (window.used_percentage / 100));
  return Number.isSafeInteger(used) ? { used, limit } : null;
}

export function decodeLiveCapture(event: RecorderEvent, input: unknown): Capture | null {
  if (event !== 'statusLine') {
    const hook = hookWire.safeParse(input);
    if (!hook.success) {
      return null;
    }
    const lifecycle = hookLifecycle(event, hook.data);
    if (!lifecycle) {
      return null;
    }
    const segments = hook.data.transcriptPath?.replaceAll('\\', '/').toLowerCase().split('/') ?? [];
    const root = segments.findIndex(
      (segment, index) =>
        segment === '.gemini' &&
        Boolean(segments[index + 1]) &&
        segments[index + 2] === 'brain' &&
        index + 3 < segments.length,
    );
    return {
      channel: 'hook',
      conversationId: hook.data.conversationId,
      storage: root === -1 ? null : (hookStorage.get(segments[root + 1]) ?? null),
      workspacePath: absoluteWorkspace(pathText.parse(hook.data.workspacePaths?.[0])),
      lifecycle,
    };
  }
  const status = statusWire.safeParse(input);
  if (!status.success) {
    return null;
  }
  const payload = status.data;
  const id = identity.safeParse(payload.conversation_id || payload.session_id);
  if (!id.success) {
    return null;
  }
  const subagents =
    payload.subagents?.slice(0, subagentLimit).flatMap((value) => {
      const parsed = statusAgent.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    }) ?? null;
  return {
    channel: 'status',
    storage: 'cli',
    conversationId: id.data,
    workspacePath: absoluteWorkspace(
      payload.workspace?.project_dir || payload.workspace?.current_dir || payload.cwd,
    ),
    lifecycle: statusLifecycle(payload, subagents),
    email: payload.email,
    subagents,
    context: tokenContext(payload.context_window),
  };
}

function accountHistory(previous: LiveSnapshot | null, email: string | undefined, now: number) {
  const history = previous?.accountObservations.filter(({ observedAt }) => observedAt <= now) ?? [];
  if (email !== undefined) {
    const next = { accountEmail: email, observedAt: now };
    const last = history.at(-1);
    const penultimate = history.at(-2);
    if (
      last?.accountEmail === email &&
      penultimate?.accountEmail === email &&
      now - penultimate.observedAt < 30_000
    ) {
      history.splice(-1, 1, next);
    } else {
      history.push(next);
    }
  }
  return history.slice(-accountObservationLimit);
}

export function liveSnapshotForCapture(
  capture: Capture,
  history: LiveSnapshot | null,
  now: number,
): LiveSnapshot {
  const previous =
    history && liveSnapshotFilename(history) === liveSnapshotFilename(capture) ? history : null;
  const state =
    capture.lifecycle.state === 'idle'
      ? previous?.state
        ? 'completed'
        : null
      : capture.lifecycle.state;
  const completedAt = previous?.state === 'completed' ? previous.stateObservedAt : null;
  const stateObservedAt =
    state === null
      ? null
      : state === 'completed' && completedAt !== null && completedAt <= now
        ? completedAt
        : now;
  return {
    storage: capture.storage,
    channel: capture.channel,
    conversationId: capture.conversationId,
    updatedAt: now,
    stateObservedAt,
    state,
    workspacePath: capture.workspacePath ?? previous?.workspacePath ?? null,
    action: capture.lifecycle.action,
    accountObservations: accountHistory(
      previous,
      capture.channel === 'status' ? capture.email : undefined,
      now,
    ),
    subagents: capture.channel === 'status' ? capture.subagents : null,
    context: capture.channel === 'status' ? capture.context : null,
  };
}
