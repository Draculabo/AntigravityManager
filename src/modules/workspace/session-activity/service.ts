import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { isEqual, uniqBy } from 'lodash-es';
import { readLastClientLoginEmails } from '@/modules/cloud-account/client-login';
import { WorkspaceProfileRepo } from '../persistence/workspace-profile-repo';
import type {
  SessionActivityContext,
  SessionActivityDetail,
  SessionActivityList,
  SessionActivityListPage,
  SessionActivityListPageInput,
  SessionActivityRef,
  SessionActivityRow,
  SessionActivityStorage,
  SessionActivityStepFilter,
  SessionActivityTimeline,
  SessionActivityToolPreview,
  SessionActivityWorkspaceClient,
} from './contracts';
import { matchesSessionActivityStep, sessionActivityRefreshIntervalMs } from './contracts';
import {
  readSessionActivityLiveObservations,
  type SessionActivityLiveObservation,
} from './live-observations';
import { prepareSessionActivityLiveSources } from './live-registration';
import {
  findActivityRoots,
  findLocalActivitySession,
  listLocalActivitySessions,
  readLocalActivityMetadata,
  type ActivityRoot,
  type ActivityWorkspace,
  type LocalActivitySession,
} from './local-sessions';
import { canResumeCliSession, openActivitySession } from './open-session';
import { readNativeTrafficSnapshot } from './native-traffic/scan-snapshot';
import { readNativeTrafficInWorker } from './native-traffic/snapshot-worker-client';
import { readActivityIndex, type IndexedSession, type SessionIndexCache } from './session-index';
import {
  readClientActivitySummary,
  projectClientSummary,
  projectClientDetail,
} from './session-details';
import { readClientSession } from './session-reader';
import { readClientActivityTimeline } from './session-execution-steps';
import { readClientToolPreview } from './tool-preview';
import {
  watchActivityRoots,
  type ActivityFileWatcher,
  type ActivityRootChange,
} from './activity-watcher';
import { changedLiveSessions, createScanSources } from './scan-sources';
import type { TranscriptCursorCache } from './session-sources';
import {
  childIsActive,
  collectSessionCandidates,
  sessionRetentionMs,
  observationFor,
  projectSessionRow,
  rankSessionCandidates,
  sessionActiveWindowMs,
  type SessionCandidate,
  type SessionRowOptions,
} from './session-rows';
import { summarizeSubagents } from './subagent-metrics';

function subagentName({ title, agent, id }: IndexedSession): string {
  return title ?? agent ?? id.slice(0, 8);
}

function accountForTurn(
  observations: SessionActivityLiveObservation['accountObservations'],
  begin: number | null,
  end: number | null,
): string | null {
  if (begin === null || end === null || end < begin) {
    return null;
  }
  const before = observations.findLast((event) => event.observedAt <= begin);
  const after = observations.find((event) => event.observedAt >= end);
  if (
    !before ||
    !after ||
    begin - before.observedAt > sessionActiveWindowMs ||
    after.observedAt - end > sessionActiveWindowMs ||
    before.accountEmail !== after.accountEmail
  ) {
    return null;
  }
  const changed = observations.some(
    (event) =>
      event.observedAt > before.observedAt &&
      event.observedAt < after.observedAt &&
      event.accountEmail !== before.accountEmail,
  );
  return changed ? null : before.accountEmail;
}

interface SessionActivityDependencies {
  home: () => string;
  workspaces: () => Promise<readonly ActivityWorkspace[]>;
  prepareLive: () => Promise<void>;
  observations: () => Promise<SessionActivityLiveObservation[]>;
  lastLoginEmails: () => Promise<Record<SessionActivityStorage, string | null>>;
  canResume: () => boolean;
  open: (
    row: SessionActivityRow,
    workspaceClient?: SessionActivityWorkspaceClient,
  ) => Promise<void>;
  now: () => number;
}

export function createSessionActivityService(
  deps: SessionActivityDependencies,
  readTraffic = readNativeTrafficSnapshot,
) {
  const sessionScanTtlMs = 60_000;
  const maxSessionScans = 8;
  const sessionScanPageSize = 12;
  const eagerSummaryLimit = 24;
  const metadataPageSize = 48;

  function candidateKey({ ref }: SessionCandidate) {
    return `${ref.storage}:${ref.id.toLowerCase()}`;
  }

  interface SessionScan {
    readonly id: string;
    readonly candidates: SessionCandidate[];
    readonly deferred: Map<string, { candidate: SessionCandidate; row: SessionActivityRow }>;
    discovered: number;
    readonly workspaces: readonly ActivityWorkspace[];
    readonly accounts: Record<SessionActivityStorage, string | null>;
    readonly canResume: boolean;
    readonly pages: Map<number, SessionActivityListPage>;
    nextIndex: number;
    complete: boolean;
    initialDelivered: boolean;
    cancelled: boolean;
    error: unknown;
    waiter: (() => void) | null;
    lastAccessAt: number;
    expiry?: ReturnType<typeof setTimeout>;
    liveTimer?: ReturnType<typeof setTimeout>;
    readonly candidateVersions: Map<string, string>;
    watcher: ActivityFileWatcher | null;
  }

  const sessionScans = new Map<string, SessionScan>();

  function releaseScan(scan: SessionScan) {
    if (scan.cancelled) {
      return;
    }
    scan.cancelled = true;
    clearTimeout(scan.liveTimer);
    clearTimeout(scan.expiry);
    sessionScans.delete(scan.id);
    scan.watcher?.close();
    scan.waiter?.();
    scan.waiter = null;
  }

  const clientSummaryCache = new Map<
    string,
    { expiresAt: number; updatedAt: number; summary: ReturnType<typeof readClientActivitySummary> }
  >();
  const transcriptCaches = new Map<string, TranscriptCursorCache>();
  const detailIndexes: SessionIndexCache = new Map();

  function transcriptCacheFor(local: LocalActivitySession): TranscriptCursorCache {
    const key = `${local.dataDir}:${local.id}`;
    const existing = transcriptCaches.get(key);
    if (existing) {
      return existing;
    }
    const created: TranscriptCursorCache = new Map();
    transcriptCaches.set(key, created);
    if (transcriptCaches.size > 250) {
      const oldest = transcriptCaches.keys().next().value;
      if (oldest !== undefined) {
        transcriptCaches.delete(oldest);
      }
    }
    return created;
  }

  function cachedClientSummary(
    local: LocalActivitySession,
    now: number,
    includeAgentMetrics = false,
  ) {
    const key = `${local.dataDir}:${local.id}:${includeAgentMetrics}`;
    const cached = clientSummaryCache.get(key);
    if (cached && cached.updatedAt === local.updatedAt && cached.expiresAt > now) {
      return cached.summary;
    }
    if (clientSummaryCache.size >= 250 && !cached) {
      const oldest = clientSummaryCache.keys().next().value;
      if (oldest !== undefined) {
        clientSummaryCache.delete(oldest);
      }
    }
    const summary = readClientActivitySummary(
      local.dataDir,
      local.id,
      includeAgentMetrics,
      transcriptCacheFor(local),
    );
    clientSummaryCache.set(key, { summary, updatedAt: local.updatedAt, expiresAt: now + 5000 });
    return summary;
  }

  async function loadSessionRow(
    candidate: SessionCandidate,
    options: SessionRowOptions & { includeMetadata?: boolean; includeMetrics: boolean },
  ): Promise<SessionActivityRow> {
    const { local } = candidate;
    const metadata =
      local && options.includeMetadata !== false ? await readLocalActivityMetadata(local) : null;
    const metrics =
      local?.transcriptPath && options.includeMetrics
        ? cachedClientSummary(local, options.now)
        : null;
    return projectSessionRow(candidate, options, metadata, metrics);
  }

  async function loadSubagentMetrics(children: readonly IndexedSession[], now: number) {
    return (
      await Promise.all(
        children.slice(0, 16).map(async (child) => {
          const localChild = await findLocalActivitySession(child.root, child.id);
          const summary = localChild?.transcriptPath
            ? cachedClientSummary(localChild, now, true)
            : undefined;
          const metrics = summary?.agentMetrics;
          const active = childIsActive(child, now);
          const action = active ? summary?.currentAction : null;
          return metrics
            ? {
                id: child.id,
                name: subagentName(child),
                status:
                  child.state === 'finished'
                    ? ('completed' as const)
                    : active
                      ? ('running' as const)
                      : null,
                ...(action && { currentAction: action }),
                ...metrics,
              }
            : null;
        }),
      )
    ).filter((item) => item !== null);
  }

  async function loginEmails(observations: readonly SessionActivityLiveObservation[]) {
    const emails = await deps.lastLoginEmails();
    const latestCli = observations
      .filter((event) => event.storage === 'cli' && event.accountEmail)
      .sort((left, right) => (right.accountObservedAt ?? 0) - (left.accountObservedAt ?? 0))
      .at(0);
    return { ...emails, cli: emails.cli ?? latestCli?.accountEmail ?? null };
  }

  async function createSessionScan(): Promise<SessionScan> {
    const { workspaces, observations, roots } = await sources();
    const now = deps.now();
    const canResume = deps.canResume();
    const scan: SessionScan = {
      id: randomUUID(),
      candidates: [],
      deferred: new Map(),
      discovered: 0,
      workspaces,
      accounts: await loginEmails(observations),
      canResume,
      pages: new Map(),
      nextIndex: 0,
      complete: false,
      initialDelivered: false,
      cancelled: false,
      error: null,
      waiter: null,
      lastAccessAt: now,
      candidateVersions: new Map(),
      watcher: null,
    };
    if (sessionScans.size >= maxSessionScans) {
      const oldest = [...sessionScans.values()].sort((a, b) => a.lastAccessAt - b.lastAccessAt)[0];
      releaseScan(oldest);
    }
    sessionScans.set(scan.id, scan);
    const wake = () => {
      scan.waiter?.();
      scan.waiter = null;
    };
    const enqueue = (batch: readonly SessionCandidate[]) => {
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
        if (scan.candidateVersions.get(key) === version) {
          continue;
        }
        scan.candidateVersions.set(key, version);
        scan.deferred.delete(key);
        additions.push(candidate);
      }
      if (additions.length > 0) {
        const replaced = new Set(additions.map(candidateKey));
        const remaining = scan.candidates.filter((item) => !replaced.has(candidateKey(item)));
        scan.candidates.splice(0, scan.candidates.length, ...additions, ...remaining);
      }
    };
    let current = observations;
    const refresh = createScanSources();
    const processChanges = async (changes: readonly ActivityRootChange[]) => {
      for (const change of changes) {
        if (scan.cancelled || scan.error) {
          return;
        }
        const batch = await refresh(change, deps.now(), current);
        if (scan.cancelled) {
          return;
        }
        for (const id of change.annotationIds) {
          scan.candidateVersions.delete(`${change.root.storage}:${id.toLowerCase()}`);
        }
        enqueue(batch);
        wake();
        await setImmediate();
      }
    };
    const fail = (error: unknown) => {
      clearTimeout(scan.liveTimer);
      scan.error = error;
      scan.watcher?.close();
      wake();
    };
    let work = Promise.resolve();
    const pollLive = async () => {
      if (scan.cancelled || scan.error) {
        return;
      }
      const next = await deps.observations();
      const changes = changedLiveSessions(current, next);
      current = next;
      await processChanges(
        roots.flatMap((root) => {
          const sessionIds = changes.get(root.storage);
          return sessionIds
            ? [{ root, sessionIds, annotationIds: new Set<string>(), indexChanged: false }]
            : [];
        }),
      );
      scheduleLive();
    };
    function scheduleLive() {
      if (!scan.cancelled && !scan.error) {
        scan.liveTimer = setTimeout(() => {
          work = work.then(pollLive).catch(fail);
        }, sessionActivityRefreshIntervalMs);
      }
    }
    scan.watcher = watchActivityRoots(roots, (changes) => {
      work = work.then(() => processChanges(changes)).catch(fail);
    });
    work = processChanges(
      roots.map((root) => ({
        root,
        sessionIds: null,
        annotationIds: new Set<string>(),
        indexChanged: true,
      })),
    )
      .catch(fail)
      .finally(() => {
        scan.complete = true;
        scheduleLive();
        wake();
      });
    return scan;
  }

  async function enrichHistory(scan: SessionScan, now: number) {
    const updates: SessionActivityRow[] = [];
    const batch = scan.deferred.entries().take(sessionScanPageSize).toArray();
    const metadata = await Promise.all(
      batch.map(([, { candidate }]) =>
        candidate.local ? readLocalActivityMetadata(candidate.local) : null,
      ),
    );
    let start = performance.now();
    for (const [position, [key, entry]] of batch.entries()) {
      if (scan.cancelled || scan.error || scan.candidates.length) {
        break;
      }
      // A watcher can invalidate queued metadata during a read or yield.
      if (scan.deferred.get(key) !== entry) {
        continue;
      }
      scan.deferred.delete(key);
      const { candidate, row } = entry;
      const { local } = candidate;
      if (local) {
        const summary = cachedClientSummary(local, now);
        const updated = projectSessionRow(
          candidate,
          {
            workspaces: scan.workspaces,
            canResume: scan.canResume,
            now,
            lastLoginEmail: scan.accounts[row.ref.storage],
          },
          metadata[position],
          summary,
        );
        if (!isEqual(updated, row)) {
          updates.push(updated);
        }
      }
      // Yield between synchronous transcript reads so a new session can preempt history.
      if (performance.now() - start >= 16) {
        await setImmediate();
        start = performance.now();
      }
    }
    return updates;
  }

  async function readSessionScanPage(
    scan: SessionScan,
    index: number,
  ): Promise<SessionActivityListPage> {
    const cached = scan.pages.get(index);
    if (cached) {
      return cached;
    }
    if (index !== scan.nextIndex) {
      throw new Error('Session scan page index is out of order.');
    }
    while (
      !scan.candidates.length &&
      !(scan.initialDelivered && scan.deferred.size) &&
      !scan.cancelled &&
      !scan.error &&
      !(scan.complete && !scan.initialDelivered)
    ) {
      await new Promise<void>((resolve) => {
        scan.waiter = resolve;
      });
    }
    if (scan.cancelled) {
      throw new Error('Session scan was cancelled.');
    }
    if (scan.error) {
      throw scan.error;
    }
    const defer = !scan.initialDelivered && scan.discovered >= eagerSummaryLimit;
    const group = scan.candidates.splice(0, defer ? metadataPageSize : sessionScanPageSize);
    const now = deps.now();
    const sessions =
      !group.length && scan.initialDelivered
        ? await enrichHistory(scan, now)
        : await Promise.all(
            group.map((candidate) =>
              loadSessionRow(candidate, {
                workspaces: scan.workspaces,
                now,
                canResume: scan.canResume,
                includeMetrics: !defer || !!candidate.live,
                includeMetadata:
                  (!defer || !!candidate.live || !candidate.local?.transcriptPath) &&
                  !(candidate.indexed?.title && candidate.indexed.workspacePath),
                lastLoginEmail: scan.accounts[candidate.ref.storage] ?? null,
              }),
            ),
          );
    scan.discovered += group.length;
    if (defer) {
      const queued = new Set(scan.candidates.map(candidateKey));
      for (const [position, candidate] of group.entries()) {
        if (!candidate.local?.transcriptPath || candidate.live) {
          continue;
        }
        const key = candidateKey(candidate);
        if (!queued.has(key)) {
          scan.deferred.set(key, { candidate, row: sessions[position] });
        }
      }
    }
    scan.initialDelivered ||= scan.complete && scan.candidates.length === 0;
    const page: SessionActivityListPage = {
      initialComplete: scan.initialDelivered,
      scanId: scan.id,
      index,
      pending: false,
      done: false,
      watching: !scan.cancelled,
      asOf: now,
      sessions,
    };
    scan.pages.set(index, page);
    scan.nextIndex += 1;
    return page;
  }

  async function sources() {
    await deps.prepareLive();
    const [workspaces, observations] = await Promise.all([deps.workspaces(), deps.observations()]);
    return { workspaces, observations, roots: await findActivityRoots(deps.home(), workspaces) };
  }

  async function lookup(roots: ActivityRoot[], ref: SessionActivityRef) {
    const paths = await Promise.all(
      roots
        .filter((root) => root.storage === ref.storage)
        .map((root) => findLocalActivitySession(root, ref.id)),
    );
    return (
      paths
        .filter((item) => item !== null)
        .sort((left, right) => right.updatedAt - left.updatedAt)
        .at(0) ?? null
    );
  }

  async function indexedRecords(roots: ActivityRoot[], id: string, cache?: SessionIndexCache) {
    const indexes = await Promise.all(roots.map((root) => readActivityIndex(root, 0, id, cache)));
    return indexes.flat().sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function forRef(ref: SessionActivityRef, cache?: SessionIndexCache) {
    const { workspaces, observations, roots } = await sources();
    const matchingRoots = roots.filter((root) => root.storage === ref.storage);
    const [local, records] = await Promise.all([
      lookup(matchingRoots, ref),
      indexedRecords(matchingRoots, ref.id, cache),
    ]);
    const live = observationFor(ref, observations);
    const indexed = records.find((item) => item.id === ref.id);
    const children = records.filter((item) => item.parent === ref.id && item.id !== ref.id);
    return {
      ref,
      local,
      live,
      indexed,
      children,
      observations,
      workspaces,
      now: deps.now(),
      canResume: deps.canResume(),
    };
  }

  return {
    async nativeTraffic() {
      const roots = await findActivityRoots(deps.home(), await deps.workspaces());
      return readTraffic(roots, deps.now());
    },

    async list(): Promise<SessionActivityList> {
      const { workspaces, observations, roots } = await sources();
      const now = deps.now();
      const canResume = deps.canResume();
      const [localRecords, rootIndexes] = await Promise.all([
        listLocalActivitySessions(roots),
        Promise.all(roots.map((root) => readActivityIndex(root, now - sessionRetentionMs))),
      ]);
      const candidates = rankSessionCandidates(
        collectSessionCandidates(localRecords, rootIndexes.flat(), observations, now),
        now,
      );
      const sessions: SessionActivityRow[] = [];
      const accounts = candidates.some(({ live }) => !live?.accountEmail)
        ? await loginEmails(observations)
        : null;
      for (let offset = 0; offset < candidates.length; offset += 12) {
        const group = candidates.slice(offset, offset + 12);
        sessions.push(
          ...(await Promise.all(
            group.map((item, index) =>
              loadSessionRow(item, {
                workspaces,
                now,
                canResume,
                includeMetrics: offset + index < eagerSummaryLimit,
                lastLoginEmail: accounts?.[item.ref.storage] ?? null,
              }),
            ),
          )),
        );
      }
      return { sessions };
    },

    async listPage(
      input: SessionActivityListPageInput,
      signal?: AbortSignal,
    ): Promise<SessionActivityListPage> {
      const now = deps.now();
      if (input.cancel) {
        if (input.scanId) {
          const scan = sessionScans.get(input.scanId);
          if (scan) {
            releaseScan(scan);
          }
        }
        return {
          scanId: input.scanId ?? randomUUID(),
          index: input.index,
          pending: false,
          done: true,
          watching: false,
          asOf: now,
          sessions: [],
        };
      }
      const scan = input.scanId ? sessionScans.get(input.scanId) : await createSessionScan();
      if (!scan) {
        throw new Error('Session scan is no longer available.');
      }
      const abort = () => releaseScan(scan);
      clearTimeout(scan.expiry);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        signal?.throwIfAborted();
        const page = await readSessionScanPage(scan, input.index);
        scan.lastAccessAt = deps.now();
        return page;
      } catch (error) {
        if (!input.scanId || scan.error || signal?.aborted) {
          releaseScan(scan);
        }
        throw error;
      } finally {
        signal?.removeEventListener('abort', abort);
        if (!scan.cancelled && !scan.waiter) {
          scan.expiry = setTimeout(abort, sessionScanTtlMs);
        }
      }
    },

    async detail(ref: SessionActivityRef): Promise<SessionActivityDetail | null> {
      const info = await forRef(ref, detailIndexes);
      const { local, live, indexed, children, now } = info;
      if (!local && !live && !indexed) {
        return null;
      }
      const lastLoginEmail = live?.accountEmail
        ? null
        : (await loginEmails(info.observations))[ref.storage];
      const metadata = local ? await readLocalActivityMetadata(local) : null;
      const parsed = local?.transcriptPath
        ? readClientSession(local.dataDir, local.id, 'detail', transcriptCacheFor(local))
        : null;
      const session = projectSessionRow(
        info,
        { ...info, lastLoginEmail },
        metadata,
        projectClientSummary(parsed),
      );
      const uniqueChildren = uniqBy(children, 'id');
      const subagentMetrics = await loadSubagentMetrics(uniqueChildren, now);
      const subagentTotals = summarizeSubagents(subagentMetrics);
      return {
        session,
        ...(live?.state &&
          live.action !== 'tool' && {
            liveTool:
              live.state === 'running' &&
              live.stateObservedAt !== null &&
              live.action &&
              !['model', 'background'].includes(live.action)
                ? { label: live.action, observedAt: live.actionObservedAt ?? live.stateObservedAt }
                : null,
          }),
        subagentMetrics,
        subagentTotals,
        ...projectClientDetail(
          parsed,
          (begin, end) => accountForTurn(live?.accountObservations ?? [], begin, end),
          session.status === 'finished' && live?.state === 'completed'
            ? live.stateObservedAt
            : null,
        ),
        contextAgents: uniqueChildren.map((child) => ({ id: child.id, name: subagentName(child) })),
        subagents:
          live?.subagents ??
          (children.length
            ? uniqueChildren.flatMap(({ id, agent, title, state, updatedAt }) =>
                state === 'finished' ||
                (state === 'running' && now - updatedAt <= sessionActiveWindowMs)
                  ? [
                      {
                        id,
                        name: title ?? id.slice(0, 8),
                        role: agent,
                        status:
                          state === 'finished' ? ('completed' as const) : ('running' as const),
                      },
                    ]
                  : [],
              )
            : null),
      };
    },

    async agentContext(
      ref: SessionActivityRef,
      agentId: string,
    ): Promise<SessionActivityContext | null> {
      const roots = await findActivityRoots(deps.home(), await deps.workspaces());
      const records = await indexedRecords(
        roots.filter((root) => root.storage === ref.storage),
        ref.id,
      );
      const child = records.find(
        ({ id, parent }) => id === agentId && id !== ref.id && parent === ref.id,
      );
      if (!child) {
        return null;
      }
      const local = await findLocalActivitySession(child.root, child.id);
      // The global CLI status line has no workspace profile ID. Keep isolated
      // profiles on their indexed data source.
      const persisted = local?.transcriptPath
        ? cachedClientSummary(local, deps.now()).context
        : null;
      if (persisted || ref.storage !== 'cli' || child.root.workspacePath !== null) {
        return persisted;
      }
      const observations = await deps.observations();
      return observationFor({ storage: ref.storage, id: child.id }, observations)?.context ?? null;
    },

    async timeline(
      ref: SessionActivityRef,
      agent?: string,
      kind?: SessionActivityStepFilter,
    ): Promise<SessionActivityTimeline> {
      const roots = (await findActivityRoots(deps.home(), await deps.workspaces())).filter(
        (root) => root.storage === ref.storage,
      );
      const records = agent === 'main' ? [] : await indexedRecords(roots, ref.id);
      const children = uniqBy(
        records.filter(
          ({ id, parent }) => id !== ref.id && parent === ref.id && (!agent || agent === id),
        ),
        'id',
      );
      const steps: SessionActivityTimeline['steps'] = [];
      let incomplete = children.length > 12;
      const main = !agent || agent === 'main' ? await lookup(roots, ref) : null;
      if (main) {
        const entries = readClientActivityTimeline(main.dataDir, main.id);
        if (entries) {
          incomplete ||= entries.incomplete;
          for (const step of entries.steps) {
            if (matchesSessionActivityStep(step, kind)) {
              steps.push({ ref, agent: null, step });
            }
          }
        } else {
          incomplete = true;
        }
      }
      for (const child of children.slice(0, 12)) {
        await setImmediate();
        const entries = readClientActivityTimeline(child.root.dataDir, child.id);
        if (!entries) {
          incomplete = true;
          continue;
        }
        incomplete ||= entries.incomplete;
        for (const step of entries.steps) {
          if (!matchesSessionActivityStep(step, kind)) {
            continue;
          }
          steps.push({
            ref: { storage: ref.storage, id: child.id },
            agent: subagentName(child),
            step,
          });
        }
      }
      steps.sort((left, right) => (right.step.occurredAt ?? -1) - (left.step.occurredAt ?? -1));
      return { steps: steps.slice(0, 500), incomplete: incomplete || steps.length > 500 };
    },

    async toolPreview(
      ref: SessionActivityRef,
      toolId: string,
    ): Promise<SessionActivityToolPreview> {
      const roots = await findActivityRoots(deps.home(), await deps.workspaces());
      const local = await lookup(roots, ref);
      return local?.transcriptPath
        ? readClientToolPreview(local.dataDir, local.id, toolId)
        : { state: 'unavailable' };
    },

    async open(
      ref: SessionActivityRef,
      workspaceClient?: SessionActivityWorkspaceClient,
    ): Promise<void> {
      const info = await forRef(ref);
      const row = await loadSessionRow(info, { ...info, includeMetrics: false });
      if (!row.openAction) {
        throw new Error('This session has no supported open action.');
      }
      if (workspaceClient && (row.openAction !== 'open-workspace' || row.client !== 'app-or-ide')) {
        throw new Error('A workspace client can only be selected for a shared App / IDE session.');
      }
      if (workspaceClient) {
        await deps.open(row, workspaceClient);
      } else {
        await deps.open(row);
      }
    },
  };
}

export const sessionActivityService = createSessionActivityService(
  {
    home: homedir,
    workspaces: () => WorkspaceProfileRepo.listProfiles(),
    prepareLive: prepareSessionActivityLiveSources,
    observations: readSessionActivityLiveObservations,
    lastLoginEmails: readLastClientLoginEmails,
    canResume: canResumeCliSession,
    open: openActivitySession,
    now: Date.now,
  },
  readNativeTrafficInWorker,
);
