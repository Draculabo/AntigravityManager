import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import type {
  SessionActivityListPage,
  SessionActivityRow,
  SessionActivityStorage,
} from './contracts';
import { sessionActivityRefreshIntervalMs } from './contracts';
import type { SessionActivityLiveObservation } from './live-observations';
import { findActivityRoots, type ActivityRoot, type ActivityWorkspace } from './local-sessions';
import type { SessionCandidate } from './session-rows';
import {
  watchActivityRoots,
  type ActivityFileWatcher,
  type ActivityRootChange,
} from './activity-watcher';
import { changedLiveSessions, ScanSources } from './scan-sources';

interface ScanDependencies {
  home(): string;
  now(): number;
  observations(): Promise<SessionActivityLiveObservation[]>;
}

export function candidateKey({ ref }: SessionCandidate) {
  return `${ref.storage}:${ref.id.toLowerCase()}`;
}

function initialChange(root: ActivityRoot): ActivityRootChange {
  return { root, sessionIds: null, annotationIds: new Set(), indexChanged: true };
}

export class SessionScan {
  readonly id = randomUUID();
  candidates: SessionCandidate[] = [];
  readonly deferred = new Map<string, { candidate: SessionCandidate; row: SessionActivityRow }>();
  // A request for the next page acknowledges the previous response.
  lastPage?: SessionActivityListPage;
  discovered = 0;
  nextIndex = 0;
  complete = false;
  initialDelivered = false;
  cancelled = false;
  error: unknown = null;
  waiter: (() => void) | null = null;
  expiry?: ReturnType<typeof setTimeout>;
  private liveTimer?: ReturnType<typeof setTimeout>;
  private readonly candidateVersions = new Map<string, string>();
  private readonly sources = new ScanSources();
  private watcher?: ActivityFileWatcher;
  private work = Promise.resolve();

  constructor(
    private readonly deps: ScanDependencies,
    readonly workspaces: readonly ActivityWorkspace[],
    readonly accounts: Record<SessionActivityStorage, string | null>,
    readonly canResume: boolean,
    private readonly roots: ActivityRoot[],
    private current: SessionActivityLiveObservation[],
  ) {}

  start() {
    this.watcher = watchActivityRoots(this.roots, this.queueChanges.bind(this));
    this.work = this.processChanges(this.roots.map(initialChange))
      .catch(this.fail.bind(this))
      .finally(this.finishInitial.bind(this));
  }

  private finishInitial() {
    this.complete = true;
    this.scheduleLive();
    this.wake();
  }

  close() {
    this.cancelled = true;
    clearTimeout(this.liveTimer);
    clearTimeout(this.expiry);
    this.watcher?.close();
    this.wake();
  }

  private queueChanges(changes: readonly ActivityRootChange[]) {
    this.work = this.work.then(this.processChanges.bind(this, changes)).catch(this.fail.bind(this));
  }

  private wake() {
    this.waiter?.();
    this.waiter = null;
  }

  private enqueue(batch: readonly SessionCandidate[]) {
    const additions: SessionCandidate[] = [];
    for (const candidate of batch) {
      const key = candidateKey(candidate);
      const version = JSON.stringify([
        candidate.local?.updatedAt ?? 0,
        candidate.indexed?.updatedAt ?? 0,
        candidate.indexed?.title,
        candidate.indexed?.state,
        candidate.live,
        candidate.children.map((child) => [child.id, child.updatedAt, child.state]),
      ]);
      if (this.candidateVersions.get(key) === version) {
        continue;
      }
      this.candidateVersions.set(key, version);
      this.deferred.delete(key);
      additions.push(candidate);
    }
    if (additions.length > 0) {
      const replaced = new Set(additions.map(candidateKey));
      const remaining = this.candidates.filter((item) => !replaced.has(candidateKey(item)));
      this.candidates = additions.concat(remaining);
    }
  }

  private async processChanges(changes: readonly ActivityRootChange[]) {
    for (const change of changes) {
      if (this.cancelled || this.error) {
        return;
      }
      const batch = await this.sources.refresh(change, this.deps.now(), this.current);
      if (this.cancelled) {
        return;
      }
      for (const id of change.annotationIds) {
        this.candidateVersions.delete(`${change.root.storage}:${id.toLowerCase()}`);
      }
      this.enqueue(batch);
      this.wake();
      await setImmediate();
    }
  }

  private fail(error: unknown) {
    clearTimeout(this.liveTimer);
    this.error = error;
    this.watcher?.close();
    this.wake();
  }

  private async pollLive() {
    if (this.cancelled || this.error) {
      return;
    }
    const [next, available] = await Promise.all([
      this.deps.observations(),
      findActivityRoots(this.deps.home(), this.workspaces),
    ]);
    if (this.cancelled) {
      return;
    }
    const live = changedLiveSessions(this.current, next);
    this.current = next;
    const changes: ActivityRootChange[] = [];
    const known = new Set(this.roots.map((root) => root.dataDir));
    for (const root of this.roots) {
      const sessionIds = live.get(root.storage);
      if (sessionIds) {
        changes.push({ root, sessionIds, annotationIds: new Set(), indexChanged: false });
      }
    }
    for (const root of available) {
      if (!known.has(root.dataDir)) {
        this.roots.push(root);
        this.watcher?.start([root]);
        changes.push(initialChange(root));
      }
    }
    await this.processChanges(changes);
    this.scheduleLive();
  }

  private queuePoll() {
    this.work = this.work.then(this.pollLive.bind(this)).catch(this.fail.bind(this));
  }

  private scheduleLive() {
    if (!this.cancelled && !this.error) {
      this.liveTimer = setTimeout(this.queuePoll.bind(this), sessionActivityRefreshIntervalMs);
    }
  }
}
