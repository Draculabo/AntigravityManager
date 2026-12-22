import fs from 'node:fs';
import path from 'node:path';
import { logger } from '@/shared/logging/logger';
import type { SessionActivityContext } from './contracts';
import { isMissingLivePath, liveSpool, requireLiveDirectory } from './live-directory';
import {
  recentAccountHistory,
  isLiveSnapshotFilename,
  liveSnapshotByteLimit,
  liveSnapshotFilename,
  liveSnapshotSchema,
  type LiveSnapshot,
} from './recorder/snapshot';
import { sessionActiveWindowMs } from './session-rows';

const snapshotReadConcurrency = 16;

export interface SessionActivityLiveObservation {
  storage: LiveSnapshot['storage'];
  conversationId: string;
  updatedAt: number;
  stateObservedAt: number | null;
  state: LiveSnapshot['state'];
  workspacePath: string | null;
  accountEmail: string | null;
  accountObservedAt: number | null;
  accountObservations: LiveSnapshot['accountObservations'];
  action: string | null;
  actionObservedAt?: number | null;
  contextObservedAt?: number | null;
  subagents: LiveSnapshot['subagents'];
  context: SessionActivityContext | null;
}

function warnSpoolRead(error: unknown) {
  logger.warn('[Session Activity] Live observations unavailable', {
    source: 'spool',
    reason:
      error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'unsupported-state',
  });
}

async function readSnapshot(
  spool: string,
  filename: string,
  now: number,
): Promise<LiveSnapshot | null> {
  const snapshot = path.join(spool, filename);
  const expected = await fs.promises.lstat(snapshot);
  if (!expected.isFile() || expected.size > liveSnapshotByteLimit) {
    return null;
  }
  const handle = await fs.promises.open(
    snapshot,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
  );
  try {
    const actual = await handle.stat();
    if (
      actual.size > liveSnapshotByteLimit ||
      !actual.isFile() ||
      actual.ino !== expected.ino ||
      actual.dev !== expected.dev
    ) {
      return null;
    }
    const buffer = Buffer.alloc(actual.size + 1);
    let bytesRead = 0;
    while (bytesRead < buffer.byteLength) {
      const chunk = await handle.read(buffer, bytesRead, buffer.byteLength - bytesRead, bytesRead);
      if (!chunk.bytesRead) {
        break;
      }
      bytesRead += chunk.bytesRead;
    }
    if (bytesRead !== actual.size) {
      return null;
    }
    const parsed: unknown = JSON.parse(buffer.toString('utf8', 0, bytesRead));
    const result = liveSnapshotSchema.safeParse(parsed);
    if (!result.success) {
      return null;
    }
    const { data } = result;
    if (
      liveSnapshotFilename(data) !== filename ||
      data.updatedAt > now ||
      (data.stateObservedAt !== null && data.stateObservedAt > data.updatedAt) ||
      data.accountObservations.some((item) => item.observedAt > data.updatedAt)
    ) {
      return null;
    }
    return data;
  } finally {
    await handle.close();
  }
}

async function loadSnapshot(spool: string, name: string, now: number) {
  try {
    return await readSnapshot(spool, name, now);
  } catch (error) {
    if (!isMissingLivePath(error) && !(error instanceof SyntaxError)) {
      warnSpoolRead(error);
    }
    return null;
  }
}

function mergeLiveSnapshots(
  snapshots: readonly [LiveSnapshot, ...LiveSnapshot[]],
  now: number,
): SessionActivityLiveObservation {
  const observations = [...snapshots].sort((a, b) => b.updatedAt - a.updatedAt);
  const latest = observations[0] ?? snapshots[0];
  const lifecycle =
    [...observations].sort((a, b) => (b.stateObservedAt ?? 0) - (a.stateObservedAt ?? 0))[0] ??
    latest;
  const statusLine = observations.find((item) => item.channel === 'status');
  const hook = observations.find((item) => item.channel === 'hook');
  const activeFresh = now - (lifecycle.stateObservedAt ?? 0) <= sessionActiveWindowMs;
  const state = lifecycle.state === 'completed' || activeFresh ? lifecycle.state : null;
  const useHook =
    lifecycle.channel === 'status' &&
    lifecycle.action === 'tool' &&
    hook?.state === 'running' &&
    now - (hook.stateObservedAt ?? 0) <= sessionActiveWindowMs &&
    hook.action !== 'model' &&
    hook.action !== 'background' &&
    hook.action !== null;
  const actionSource = useHook ? hook : lifecycle;
  const accountObservations = recentAccountHistory(
    observations
      .flatMap((item) => item.accountObservations)
      .sort((a, b) => a.observedAt - b.observedAt),
  );
  const account = accountObservations.at(-1);
  const showLiveChildren = statusLine && now - statusLine.updatedAt <= sessionActiveWindowMs;
  return {
    storage: latest.storage,
    conversationId: latest.conversationId,
    updatedAt: latest.updatedAt,
    stateObservedAt: state ? lifecycle.stateObservedAt : null,
    state,
    workspacePath: observations.find((item) => item.workspacePath !== null)?.workspacePath ?? null,
    accountEmail: account?.accountEmail ?? null,
    accountObservedAt: account?.observedAt ?? null,
    accountObservations,
    action: state === 'running' ? actionSource.action : null,
    actionObservedAt: state === 'running' ? actionSource.stateObservedAt : null,
    contextObservedAt: showLiveChildren && statusLine.context ? statusLine.updatedAt : null,
    subagents: showLiveChildren && state !== 'completed' ? statusLine.subagents : null,
    context:
      showLiveChildren && statusLine.context ? { ...statusLine.context, breakdown: [] } : null,
  };
}

export async function readSessionActivityLiveObservations(
  spool = liveSpool(),
  now = Date.now(),
): Promise<SessionActivityLiveObservation[]> {
  try {
    requireLiveDirectory(spool, 'existing');
    const entries = await fs.promises.readdir(spool, { withFileTypes: true });
    const names = entries
      .filter((item) => item.isFile() && isLiveSnapshotFilename(item.name))
      .map((item) => item.name);
    const bySession = new Map<string, [LiveSnapshot, ...LiveSnapshot[]]>();
    for (let index = 0; index < names.length; index += snapshotReadConcurrency) {
      const snapshots = await Promise.all(
        names
          .slice(index, index + snapshotReadConcurrency)
          .map((name) => loadSnapshot(spool, name, now)),
      );
      for (const snapshot of snapshots) {
        if (!snapshot) {
          continue;
        }
        const key = `${snapshot.storage}:${snapshot.conversationId}`;
        const previous = bySession.get(key);
        if (previous) {
          previous.push(snapshot);
        } else {
          bySession.set(key, [snapshot]);
        }
      }
    }
    return [...bySession.values()].map((snapshots) => mergeLiveSnapshots(snapshots, now));
  } catch (error) {
    if (!isMissingLivePath(error)) {
      warnSpoolRead(error);
    }
    return [];
  }
}
