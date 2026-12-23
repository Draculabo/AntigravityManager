import { basename, isAbsolute } from 'node:path';
import type {
  SessionActivityRef,
  SessionActivityRow,
  SessionActivityStatus,
  SessionActivityStorage,
} from './contracts';
import type { SessionActivityLiveObservation } from './live-observations';
import {
  workspaceForPath,
  type ActivityWorkspace,
  type LocalActivitySession,
  type readLocalActivityMetadata,
} from './local-sessions';
import type { IndexedSession } from './session-index';

export interface SessionCandidate {
  ref: SessionActivityRef;
  local: LocalActivitySession | null;
  live: SessionActivityLiveObservation | undefined;
  indexed: IndexedSession | undefined;
  children: IndexedSession[];
}

export interface SessionRowOptions {
  workspaces: readonly ActivityWorkspace[];
  now: number;
  canResume: boolean;
  lastLoginEmail?: string | null;
}

export const sessionRetentionMs = 24 * 60 * 60 * 1000;
export const sessionActiveWindowMs = 2 * 60 * 1000;
const statusOrder = {
  'awaiting-confirmation': 0,
  running: 1,
  'recently-active': 2,
  finished: 3,
  unknown: 4,
} satisfies Record<SessionActivityStatus, number>;

function storageForObservation(
  observation: SessionActivityLiveObservation,
): SessionActivityStorage | null {
  return observation.storage === 'app' ? 'desktop' : observation.storage;
}

function refKey(ref: SessionActivityRef): string {
  return `${ref.storage}:${ref.id.toLowerCase()}`;
}

function statusAt(
  local: LocalActivitySession | null,
  live: SessionActivityLiveObservation | undefined,
  indexed: IndexedSession | undefined,
  children: IndexedSession[],
  now: number,
): SessionActivityStatus {
  if (live?.state === 'waiting') {
    return 'awaiting-confirmation';
  }
  if (live?.state === 'running') {
    return 'running';
  }
  if (children.some((child) => childIsActive(child, now))) {
    return 'running';
  }
  // SQLite can flush final usage after completion without a new conversation step.
  const transcriptTime = local?.transcriptUpdatedAt ?? 0;
  if (live?.state === 'completed' && transcriptTime <= (live.stateObservedAt ?? 0)) {
    return 'finished';
  }
  if (
    indexed?.state === 'running' &&
    now - Math.max(indexed.updatedAt, local?.updatedAt ?? 0) <= sessionActiveWindowMs
  ) {
    return 'running';
  }
  if (indexed?.state === 'finished' && transcriptTime <= indexed.updatedAt + 5000) {
    return 'finished';
  }
  if (local && now - local.updatedAt <= sessionActiveWindowMs) {
    return 'recently-active';
  }
  return 'unknown';
}

export function childIsActive(child: IndexedSession, now: number) {
  return child.state === 'running' && now - child.updatedAt <= sessionActiveWindowMs;
}

function activityTime(
  local: LocalActivitySession | null,
  live: SessionActivityLiveObservation | undefined,
  indexed?: IndexedSession,
) {
  return Math.max(
    local?.updatedAt ?? 0,
    (live?.state === 'completed' ? live.stateObservedAt : live?.updatedAt) ?? 0,
    indexed?.updatedAt ?? 0,
  );
}

export function observationFor(
  ref: SessionActivityRef,
  observations: readonly SessionActivityLiveObservation[],
): SessionActivityLiveObservation | undefined {
  return observations.find(
    (observation) =>
      storageForObservation(observation) === ref.storage &&
      observation.conversationId.toLowerCase() === ref.id.toLowerCase(),
  );
}

export function collectSessionCandidates(
  localRecords: readonly LocalActivitySession[],
  indexedRecords: readonly IndexedSession[],
  observations: readonly SessionActivityLiveObservation[],
  now: number,
): SessionCandidate[] {
  const locals = localRecords.toSorted((left, right) => right.updatedAt - left.updatedAt);
  const localsByRef = new Map<string, LocalActivitySession>();
  for (const local of locals) {
    const key = refKey(local);
    if (!localsByRef.has(key)) {
      localsByRef.set(key, local);
    }
  }
  const refs = new Map<string, SessionActivityRef>();
  const indexedByRef = new Map<string, IndexedSession>();
  const childrenByRef = new Map<string, IndexedSession[]>();
  for (const item of indexedRecords.toSorted((a, b) => b.updatedAt - a.updatedAt)) {
    const ref = { storage: item.root.storage, id: item.id };
    const key = refKey(ref);
    if (indexedByRef.has(key)) {
      continue;
    }
    indexedByRef.set(key, item);
    if (item.parent) {
      const parent = { storage: ref.storage, id: item.parent };
      const parentKey = refKey(parent);
      const children = childrenByRef.get(parentKey) ?? [];
      children.push(item);
      childrenByRef.set(parentKey, children);
      if (childIsActive(item, now)) {
        refs.set(parentKey, parent);
      }
    } else if (item.updatedAt >= now - sessionRetentionMs) {
      refs.set(key, ref);
    }
  }
  for (const local of locals) {
    if (local.updatedAt >= now - sessionRetentionMs) {
      const ref = { storage: local.storage, id: local.id };
      refs.set(refKey(ref), ref);
    }
  }
  for (const live of observations) {
    const storage = storageForObservation(live);
    if (
      storage &&
      (activityTime(null, live) >= now - sessionRetentionMs ||
        live.state === 'running' ||
        live.state === 'waiting')
    ) {
      const ref = { storage, id: live.conversationId };
      refs.set(refKey(ref), ref);
    }
  }
  return [...refs.values()]
    .filter((ref) => !indexedByRef.get(refKey(ref))?.parent)
    .map((ref) => ({
      ref,
      local: localsByRef.get(refKey(ref)) ?? null,
      live: observationFor(ref, observations),
      indexed: indexedByRef.get(refKey(ref)),
      children: childrenByRef.get(refKey(ref)) ?? [],
    }));
}

export function rankSessionCandidates(
  candidates: readonly SessionCandidate[],
  now: number,
): SessionCandidate[] {
  return candidates.toSorted((left, right) => {
    const priority =
      statusOrder[statusAt(left.local, left.live, left.indexed, left.children, now)] -
      statusOrder[statusAt(right.local, right.live, right.indexed, right.children, now)];
    return (
      priority ||
      activityTime(right.local, right.live, right.indexed) -
        activityTime(left.local, left.live, left.indexed)
    );
  });
}

export function projectSessionRow(
  { ref, local, live, indexed, children }: SessionCandidate,
  { workspaces, now, canResume, lastLoginEmail = null }: SessionRowOptions,
  metadata: Awaited<ReturnType<typeof readLocalActivityMetadata>> | null,
  metrics:
    | (Pick<SessionActivityRow, 'context' | 'currentAction'> & { lastTool: string | null })
    | null,
): SessionActivityRow {
  const workspacePath =
    (ref.storage === 'cli'
      ? (indexed?.workspacePath ?? live?.workspacePath)
      : (live?.workspacePath ?? indexed?.workspacePath)) ??
    metadata?.workspacePath ??
    null;
  const workspace = workspaceForPath(workspacePath, workspaces);
  const status = statusAt(local, live, indexed, children, now);
  const observedContext = live?.context;
  const parsedContext = metrics?.context;
  const persistedIsNewer =
    live?.state === 'completed' ||
    (local?.updatedAt ?? 0) > (live?.contextObservedAt ?? live?.updatedAt ?? 0);
  const context =
    !persistedIsNewer &&
    observedContext &&
    parsedContext &&
    observedContext.used === parsedContext.used &&
    observedContext.limit === parsedContext.limit
      ? { ...observedContext, breakdown: parsedContext.breakdown }
      : persistedIsNewer
        ? (parsedContext ?? observedContext ?? null)
        : (observedContext ?? parsedContext ?? null);
  const currentAction =
    status === 'awaiting-confirmation'
      ? (live?.action ?? metrics?.lastTool)
      : live?.state === 'completed'
        ? metrics?.currentAction
        : (live?.action ?? metrics?.currentAction);
  const client = ref.storage === 'desktop' ? 'app-or-ide' : ref.storage;
  let openAction: SessionActivityRow['openAction'] = null;
  if (workspacePath && isAbsolute(workspacePath)) {
    if (client !== 'cli') {
      openAction = 'open-workspace';
    } else if (
      local?.transcriptPath &&
      canResume &&
      (status === 'finished' || status === 'unknown')
    ) {
      openAction = 'resume-cli';
    }
  }
  return {
    ref,
    client,
    title:
      indexed?.title ??
      metadata?.title ??
      (workspacePath ? basename(workspacePath) : ref.id.slice(0, 8)),
    workspacePath,
    workspaceName: workspace?.name ?? null,
    account: live?.accountEmail ?? lastLoginEmail,
    accountSource: live?.accountEmail ? 'session' : lastLoginEmail ? 'last-login' : null,
    updatedAt: Math.max(
      activityTime(local, live, indexed),
      ...children.map((child) => child.updatedAt),
    ),
    status,
    currentAction: currentAction ?? null,
    context,
    activeSubagents:
      live?.subagents?.filter((subagent) => subagent.status === 'running').length ??
      (children.length > 0 ? children.filter((child) => childIsActive(child, now)).length : null),
    openAction,
  };
}
