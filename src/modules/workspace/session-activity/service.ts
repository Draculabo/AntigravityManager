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
  TimelineCursor,
  SessionActivityToolPreview,
  SessionActivityWorkspaceClient,
} from './contracts';
import { matchesSessionActivityStep } from './contracts';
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
import { SessionScan, candidateKey } from './session-scan';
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

const sessionScanTtlMs = 60_000;
const sessionScanPageSize = 12;
const eagerSummaryLimit = 24;
const metadataPageSize = 48;

export function createSessionActivityService(
  deps: SessionActivityDependencies,
  readTraffic = readNativeTrafficSnapshot,
) {
  return new SessionActivityService(deps, readTraffic);
}
export class SessionActivityService {
  constructor(
    private readonly deps: SessionActivityDependencies,
    private readonly readTraffic: typeof readNativeTrafficSnapshot,
  ) {}
  private readonly sessionScans = new Map<string, SessionScan>();

  private releaseScan(scan: SessionScan) {
    this.sessionScans.delete(scan.id);
    scan.close();
  }

  private readonly clientSummaryCache = new Map<
    string,
    { expiresAt: number; updatedAt: number; summary: ReturnType<typeof readClientActivitySummary> }
  >();
  private readonly transcriptCaches = new Map<string, TranscriptCursorCache>();
  private readonly detailIndexes: SessionIndexCache = new Map();

  private transcriptCacheFor(local: LocalActivitySession): TranscriptCursorCache {
    const key = `${local.dataDir}:${local.id}`;
    const existing = this.transcriptCaches.get(key);
    if (existing) {
      return existing;
    }
    const created: TranscriptCursorCache = new Map();
    this.transcriptCaches.set(key, created);
    if (this.transcriptCaches.size > 250) {
      const oldest = this.transcriptCaches.keys().next().value;
      if (oldest !== undefined) {
        this.transcriptCaches.delete(oldest);
      }
    }
    return created;
  }

  private cachedClientSummary(
    local: LocalActivitySession,
    now: number,
    includeAgentMetrics = false,
  ) {
    const key = `${local.dataDir}:${local.id}:${includeAgentMetrics}`;
    const cached = this.clientSummaryCache.get(key);
    if (cached && cached.updatedAt === local.updatedAt && cached.expiresAt > now) {
      return cached.summary;
    }
    if (this.clientSummaryCache.size >= 250 && !cached) {
      const oldest = this.clientSummaryCache.keys().next().value;
      if (oldest !== undefined) {
        this.clientSummaryCache.delete(oldest);
      }
    }
    const summary = readClientActivitySummary(
      local.dataDir,
      local.id,
      includeAgentMetrics,
      this.transcriptCacheFor(local),
    );
    this.clientSummaryCache.set(key, {
      summary,
      updatedAt: local.updatedAt,
      expiresAt: now + 5000,
    });
    return summary;
  }

  private async loadSessionRow(
    candidate: SessionCandidate,
    options: SessionRowOptions & { includeMetadata?: boolean; includeMetrics: boolean },
  ): Promise<SessionActivityRow> {
    const { local } = candidate;
    const metadata =
      local && options.includeMetadata !== false ? await readLocalActivityMetadata(local) : null;
    const metrics =
      local?.transcriptPath && options.includeMetrics
        ? this.cachedClientSummary(local, options.now)
        : null;
    return projectSessionRow(candidate, options, metadata, metrics);
  }

  private async loadSubagentMetric(child: IndexedSession, now: number) {
    const localChild = await findLocalActivitySession(child.root, child.id);
    const summary = localChild?.transcriptPath
      ? this.cachedClientSummary(localChild, now, true)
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
  }
  private async loadSubagentMetrics(children: readonly IndexedSession[], now: number) {
    const metrics: NonNullable<SessionActivityDetail['subagentMetrics']> = [];
    const batchSize = 16;
    for (let offset = 0; offset < children.length; offset += batchSize) {
      const batch = children.slice(offset, offset + batchSize);
      const results = await Promise.all(batch.map((child) => this.loadSubagentMetric(child, now)));
      for (const result of results) {
        if (result) {
          metrics.push(result);
        }
      }
    }
    return metrics;
  }

  private async loginEmails(observations: readonly SessionActivityLiveObservation[]) {
    const emails = await this.deps.lastLoginEmails();
    const latestCli = observations
      .filter((event) => event.storage === 'cli' && event.accountEmail)
      .sort((left, right) => (right.accountObservedAt ?? 0) - (left.accountObservedAt ?? 0))
      .at(0);
    return { ...emails, cli: emails.cli ?? latestCli?.accountEmail ?? null };
  }

  private async createSessionScan(): Promise<SessionScan> {
    const { workspaces, observations, roots } = await this.sources();
    const scan = new SessionScan(
      this.deps,
      workspaces,
      await this.loginEmails(observations),
      this.deps.canResume(),
      roots,
      observations,
    );
    scan.start();
    this.sessionScans.set(scan.id, scan);
    return scan;
  }

  private async enrichHistory(scan: SessionScan, now: number) {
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
        const summary = this.cachedClientSummary(local, now);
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

  private async readSessionScanPage(
    scan: SessionScan,
    index: number,
  ): Promise<SessionActivityListPage> {
    if (scan.lastPage?.index === index) {
      return scan.lastPage;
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
    const now = this.deps.now();
    const sessions =
      !group.length && scan.initialDelivered
        ? await this.enrichHistory(scan, now)
        : await Promise.all(
            group.map((candidate) =>
              this.loadSessionRow(candidate, {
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
    scan.lastPage = page;
    scan.nextIndex += 1;
    return page;
  }

  private async sources() {
    await this.deps.prepareLive();
    const [workspaces, observations] = await Promise.all([
      this.deps.workspaces(),
      this.deps.observations(),
    ]);
    return {
      workspaces,
      observations,
      roots: await findActivityRoots(this.deps.home(), workspaces),
    };
  }

  private async lookup(roots: ActivityRoot[], ref: SessionActivityRef) {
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

  private async indexedRecords(roots: ActivityRoot[], id: string, cache?: SessionIndexCache) {
    const indexes = await Promise.all(roots.map((root) => readActivityIndex(root, 0, id, cache)));
    return indexes.flat().sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private async forRef(ref: SessionActivityRef, cache?: SessionIndexCache) {
    const { workspaces, observations, roots } = await this.sources();
    const matchingRoots = roots.filter((root) => root.storage === ref.storage);
    const [local, records] = await Promise.all([
      this.lookup(matchingRoots, ref),
      this.indexedRecords(matchingRoots, ref.id, cache),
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
      now: this.deps.now(),
      canResume: this.deps.canResume(),
    };
  }

  async nativeTraffic() {
    const roots = await findActivityRoots(this.deps.home(), await this.deps.workspaces());
    return this.readTraffic(roots, this.deps.now());
  }

  async list(): Promise<SessionActivityList> {
    const { workspaces, observations, roots } = await this.sources();
    const now = this.deps.now();
    const canResume = this.deps.canResume();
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
      ? await this.loginEmails(observations)
      : null;
    for (let offset = 0; offset < candidates.length; offset += 12) {
      const group = candidates.slice(offset, offset + 12);
      sessions.push(
        ...(await Promise.all(
          group.map((item, index) =>
            this.loadSessionRow(item, {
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
  }

  async listPage(
    input: SessionActivityListPageInput,
    signal?: AbortSignal,
  ): Promise<SessionActivityListPage> {
    const now = this.deps.now();
    if (input.cancel) {
      if (input.scanId) {
        const scan = this.sessionScans.get(input.scanId);
        if (scan) {
          this.releaseScan(scan);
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
    const scan = input.scanId
      ? this.sessionScans.get(input.scanId)
      : await this.createSessionScan();
    if (!scan) {
      throw new Error('Session scan is no longer available.');
    }
    const abort = this.releaseScan.bind(this, scan);
    clearTimeout(scan.expiry);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      signal?.throwIfAborted();
      const page = await this.readSessionScanPage(scan, input.index);
      return page;
    } catch (error) {
      if (!input.scanId || scan.error || signal?.aborted) {
        this.releaseScan(scan);
      }
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (!scan.cancelled && !scan.waiter) {
        scan.expiry = setTimeout(abort, sessionScanTtlMs);
      }
    }
  }

  async detail(
    ref: SessionActivityRef,
    beforeTurn?: number,
  ): Promise<SessionActivityDetail | null> {
    const info = await this.forRef(ref, this.detailIndexes);
    const { local, live, indexed, children, now } = info;
    if (!local && !live && !indexed) {
      return null;
    }
    const lastLoginEmail = live?.accountEmail
      ? null
      : (await this.loginEmails(info.observations))[ref.storage];
    const metadata = local ? await readLocalActivityMetadata(local) : null;
    const parsed = local?.transcriptPath
      ? readClientSession(local.dataDir, local.id, 'detail', this.transcriptCacheFor(local))
      : null;
    const session = projectSessionRow(
      info,
      { ...info, lastLoginEmail },
      metadata,
      projectClientSummary(parsed),
    );
    const uniqueChildren = uniqBy(children, 'id');
    const subagentMetrics = await this.loadSubagentMetrics(uniqueChildren, now);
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
        session.status === 'finished' && live?.state === 'completed' ? live.stateObservedAt : null,
        beforeTurn,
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
                      status: state === 'finished' ? ('completed' as const) : ('running' as const),
                    },
                  ]
                : [],
            )
          : null),
    };
  }

  async agentContext(
    ref: SessionActivityRef,
    agentId: string,
  ): Promise<SessionActivityContext | null> {
    const roots = await findActivityRoots(this.deps.home(), await this.deps.workspaces());
    const records = await this.indexedRecords(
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
      ? this.cachedClientSummary(local, this.deps.now()).context
      : null;
    if (persisted || ref.storage !== 'cli' || child.root.workspacePath !== null) {
      return persisted;
    }
    const observations = await this.deps.observations();
    return observationFor({ storage: ref.storage, id: child.id }, observations)?.context ?? null;
  }

  async timeline(
    ref: SessionActivityRef,
    agent?: string,
    kind?: SessionActivityStepFilter,
    after?: TimelineCursor,
  ): Promise<SessionActivityTimeline> {
    const roots = (await findActivityRoots(this.deps.home(), await this.deps.workspaces())).filter(
      (root) => root.storage === ref.storage,
    );
    const records = agent === 'main' ? [] : await this.indexedRecords(roots, ref.id);
    const children = uniqBy(
      records.filter(
        ({ id, parent }) => id !== ref.id && parent === ref.id && (!agent || agent === id),
      ),
      'id',
    );
    const steps: SessionActivityTimeline['steps'] = [];
    let incomplete = false;
    const main = !agent || agent === 'main' ? await this.lookup(roots, ref) : null;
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
    for (const child of children) {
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
    // New steps can arrive before a loaded page between requests.
    const start = after
      ? steps.findIndex(
          (item) => item.ref.id === after.sessionId && item.step.id === after.stepId,
        ) + 1
      : 0;
    if (after && !start) {
      throw new Error('Execution history changed. Refresh the timeline.');
    }
    const page = steps.slice(start, start + 100);
    const last = page.at(-1);
    return {
      steps: page,
      incomplete,
      ...(last &&
        start + page.length < steps.length && {
          nextStep: { sessionId: last.ref.id, stepId: last.step.id },
        }),
    };
  }

  async toolPreview(ref: SessionActivityRef, toolId: string): Promise<SessionActivityToolPreview> {
    const roots = await findActivityRoots(this.deps.home(), await this.deps.workspaces());
    const local = await this.lookup(roots, ref);
    return local?.transcriptPath
      ? readClientToolPreview(local.dataDir, local.id, toolId)
      : { state: 'unavailable' };
  }

  async open(
    ref: SessionActivityRef,
    workspaceClient?: SessionActivityWorkspaceClient,
  ): Promise<void> {
    const info = await this.forRef(ref);
    const row = await this.loadSessionRow(info, { ...info, includeMetrics: false });
    if (!row.openAction) {
      throw new Error('This session has no supported open action.');
    }
    if (workspaceClient && (row.openAction !== 'open-workspace' || row.client !== 'app-or-ide')) {
      throw new Error('A workspace client can only be selected for a shared App / IDE session.');
    }
    if (workspaceClient) {
      await this.deps.open(row, workspaceClient);
    } else {
      await this.deps.open(row);
    }
  }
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
