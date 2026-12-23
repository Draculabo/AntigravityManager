import { randomUUID } from 'node:crypto';
import {
  appendFile,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { call } from '@orpc/server';
import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import recorderSource from 'virtual:session-activity-recorder';
import {
  readSessionActivityLiveObservations,
  type SessionActivityLiveObservation,
} from '@/modules/workspace/session-activity/live-observations';
import { projectSession } from '@/modules/workspace/session-activity/projection/session-projection';
import { readConversationDatabase } from '@/modules/workspace/session-activity/storage/conversation-database';
import { registerLiveSessionActivity } from '@/modules/workspace/session-activity/live-registration';
import {
  observationFor,
  projectSessionRow,
} from '@/modules/workspace/session-activity/session-rows';
import { createSessionActivityRouter } from '@/modules/workspace/session-activity/router';
import { createSessionActivityService } from '@/modules/workspace/session-activity/service';
import * as localSessions from '@/modules/workspace/session-activity/local-sessions';
import * as sessionIndex from '@/modules/workspace/session-activity/session-index';
import * as transcripts from '@/modules/workspace/session-activity/storage/transcript-reader';
import { readNativeTrafficSnapshot } from '@/modules/workspace/session-activity/native-traffic/scan-snapshot';
import { runSessionActivityRecorder } from '../support/session-activity-recorder-harness';

vi.mock('electron', () => ({ app: {}, safeStorage: {} }));
vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});
vi.mock('@/modules/workspace/persistence/workspace-profile-repo', () => ({
  WorkspaceProfileRepo: { listProfiles: vi.fn() },
}));
vi.mock('@/modules/antigravity-runtime', () => ({
  detectAgyCliExecutablePath: vi.fn(),
  prepareLaunchContext: vi.fn(),
  startFromContext: vi.fn(),
}));

const waitingId = '66e65e53-654b-41c5-9f93-a1d874c27744';
const activeId = '179600dc-21c2-4339-9ea7-ceb61a54ca22';
const finishedId = 'c740e579-d899-429f-8237-5a1612022683';
const archivedId = 'f6937280-952b-4cd1-8a04-259ed3cfc9b5';
const now = 1_800_000_000_000;
let home: string;
let spool: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'agm-session-activity-'));
  spool = join(home, 'spool');
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function transcript(
  product: string,
  id: string,
  updatedAt: number,
  content = 'Synthetic session',
) {
  const file = join(
    home,
    '.gemini',
    product,
    'brain',
    id,
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  await mkdir(dirname(file), { recursive: true });
  await writeFile(
    file,
    JSON.stringify({
      type: 'USER_INPUT',
      content,
      step_index: 0,
      created_at: new Date(updatedAt - 1000).toISOString(),
    }) + '\n',
  );
  await utimes(file, new Date(updatedAt), new Date(updatedAt));
}

function observation(
  id: string,
  state: SessionActivityLiveObservation['state'],
  stateObservedAt: number,
): SessionActivityLiveObservation {
  return {
    storage: 'cli',
    conversationId: id,
    updatedAt: now - 100,
    stateObservedAt,
    state,
    workspacePath: home,
    accountEmail: 'second@example.com',
    accountObservedAt: now - 300,
    accountObservations: [{ accountEmail: 'second@example.com', observedAt: now - 300 }],
    action: null,
    subagents: null,
    context: null,
  };
}

describe('workspace session activity', () => {
  it('keeps every eligible summary in a large index, including the oldest', async () => {
    const file = join(home, 'conversation_summaries.db');
    await copyFile('src/tests/fixtures/workspace-session-activity.db', file);
    const summaries = sqliteTable('conversation_summaries', {
      id: text('conversation_id'),
      modified: text('last_modified_time'),
    });
    const records = Array.from({ length: 1100 }, (_, index) => ({
      id: randomUUID(),
      modified: new Date(now - index * 1000).toISOString().replace('T', ' '),
    }));
    const database = new Database(file);
    try {
      drizzle(database).insert(summaries).values(records).run();
    } finally {
      database.close();
    }
    const indexed = await sessionIndex.readActivityIndex(
      { storage: 'cli', dataDir: await realpath(home), workspacePath: null },
      now - 1100 * 1000,
    );
    const ids = new Set<string>(records.map((record) => record.id));
    expect(indexed.map((record) => record.id).filter((id) => ids.has(id))).toEqual([...ids]);
  });

  it('replaces provisional usage per turn and sums distinct requests exactly once', async () => {
    const root = join(home, '.gemini', 'antigravity-cli');
    await transcript('antigravity-cli', activeId, now);
    const file = join(root, 'brain', activeId, '.system_generated', 'logs', 'transcript.jsonl');
    await appendFile(
      file,
      [
        { type: 'PLANNER_RESPONSE', step_index: 1, output_tokens: 900 },
        { type: 'USER_INPUT', step_index: 2, content: 'Next' },
        { type: 'PLANNER_RESPONSE', step_index: 3, output_tokens: 40 },
      ]
        .map((step) => JSON.stringify(step))
        .join('\n'),
    );
    await mkdir(join(root, 'conversations'), { recursive: true });
    await copyFile(
      'src/tests/fixtures/workspace-session-activity.db',
      join(root, 'conversations', activeId + '.db'),
    );
    const database = readConversationDatabase(root, activeId);
    if (!database?.generations.length) {
      throw new Error('Missing generation fixture');
    }
    const transcriptSteps = transcripts.readTranscriptSteps(file);
    const read = () =>
      projectSession(activeId, { database, transcriptSteps, checklist: null }).telemetry;
    const [record] = database.generations;
    database.generations = [];
    expect(read()).toMatchObject({ totalTokens: 940, usageSource: 'transcript' });
    database.generations.push({ ...record, stepIndices: [1] });
    expect(read()).toMatchObject({ totalTokens: 2140, usageSource: 'mixed' });
    database.generations.push({ ...record, index: 2, requestId: 'second', stepIndices: [3] });
    expect(read()).toMatchObject({ totalTokens: 4200, requestCount: 2, usageSource: 'sqlite' });
  });

  it('returns every checklist item through the detail router', async () => {
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });

    await transcript('antigravity-cli', activeId, now);
    const tasks = Array.from({ length: 40 }, (_, i) => ({ title: 'Step ' + i, status: 'pending' }));
    await writeFile(
      join(home, '.gemini', 'antigravity-cli', 'brain', activeId, 'task.md'),
      tasks.map((item) => '- [ ] ' + item.title).join('\n'),
    );
    await utimes(
      join(home, '.gemini', 'antigravity-cli', 'brain', activeId, 'task.md'),
      new Date(now),
      new Date(now),
    );
    const detail = await call(createSessionActivityRouter(service).detail, {
      storage: 'cli',
      id: activeId,
    });
    expect(detail?.overview?.progress?.tasks).toEqual(tasks);
  });
  it('keeps earlier consumers subscribed when more scans start', async ({ onTestFinished }) => {
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });

    const ids: string[] = [];
    onTestFinished(async () => {
      for (const scanId of ids) {
        await service.listPage({ scanId, index: 0, cancel: true });
      }
    });
    for (let index = 0; index < 9; index++) {
      const page = await service.listPage({ index: 0, cancel: false });
      ids.push(page.scanId);
    }
    const first = await service.listPage({ scanId: ids[0], index: 0, cancel: false });
    expect(first.scanId).toBe(ids[0]);
  });

  it('discovers the first CLI root while the original scan stays open', async ({
    onTestFinished,
  }) => {
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });

    const { scanId } = await service.listPage({ index: 0, cancel: false });
    onTestFinished(async () => {
      await service.listPage({ scanId, index: 0, cancel: true });
    });
    await transcript('antigravity-cli', activeId, now);
    const update = await service.listPage({ scanId, index: 1, cancel: false });
    expect(update.sessions.map((row) => row.ref)).toEqual([{ storage: 'cli', id: activeId }]);
  }, 15000);

  it('refreshes a watched tool from live observations without a transcript write', async ({
    onTestFinished,
  }) => {
    await transcript('antigravity-cli', activeId, now);
    const live: SessionActivityLiveObservation[] = [];
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [...live],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });
    let page = await service.listPage({ index: 0, cancel: false });
    const { scanId } = page;
    onTestFinished(async () => {
      await service.listPage({ scanId, index: 0, cancel: true });
    });
    while (!page.initialComplete) {
      page = await service.listPage({ scanId, index: page.index + 1, cancel: false });
    }
    live.push({ ...observation(activeId, 'running', now), action: 'read_file' });
    const update = await service.listPage({ scanId, index: page.index + 1, cancel: false });
    expect(update).toMatchObject({
      initialComplete: true,
      watching: true,
      sessions: [
        { ref: { storage: 'cli', id: activeId }, status: 'running', currentAction: 'read_file' },
      ],
    });
  }, 10000);

  it('reuses unchanged detail sources and refreshes a replaced index and appended transcript', async () => {
    const root = join(home, '.gemini', 'antigravity-cli');
    const id = '53f35c8d-ade9-4b92-8a4e-cf7b997c672b';
    const ref = { storage: 'cli', id } as const;
    await transcript('antigravity-cli', id, now);
    const logs = join(root, 'brain', id, '.system_generated', 'logs');
    const full = join(logs, 'transcript_full.jsonl');
    await copyFile(join(logs, 'transcript.jsonl'), full);
    const db = join(root, 'conversation_summaries.db');
    await copyFile('src/tests/fixtures/workspace-session-activity.db', db);
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });
    const first = await service.detail(ref);
    expect(first?.contextAgents).toHaveLength(1);
    const reads = vi.spyOn(transcripts, 'readTranscriptSteps');
    const queries = vi.spyOn(Database.prototype, 'prepare');
    try {
      expect(await service.detail(ref)).toEqual(first);
      expect({ fullReads: reads.mock.calls.length, queries: queries.mock.calls.length }).toEqual({
        fullReads: 0,
        queries: 0,
      });
      await appendFile(
        full,
        JSON.stringify({ type: 'USER_INPUT', step_index: 1, content: 'Second question' }) + '\n',
      );
      const writer = new Database(db);
      try {
        writer.pragma('journal_mode = WAL');
        writer.pragma('wal_autocheckpoint = 0');
        expect((await service.detail(ref))?.contextAgents).toHaveLength(1);
        const summaries = sqliteTable('conversation_summaries', {
          id: text('conversation_id'),
          title: text('title'),
        });
        drizzle(writer)
          .update(summaries)
          .set({ title: 'Renamed child' })
          .where(eq(summaries.id, finishedId))
          .run();
        expect((await service.detail(ref))?.contextAgents).toEqual([
          { id: finishedId, name: 'Renamed child' },
        ]);
      } finally {
        writer.close();
      }
      await writeFile(db, '');
      const updated = await service.detail(ref);
      expect(updated?.contextAgents).toEqual([]);
      expect(updated?.turns).toHaveLength(2);
    } finally {
      reads.mockRestore();
      queries.mockRestore();
    }
  });

  it('keeps same-ID live actions scoped to the identified client', () => {
    const live = observation(activeId, 'running', now);
    const observations = [
      { ...live, storage: null, action: 'unknown_tool' },
      { ...live, storage: 'app' as const, action: 'app_tool' },
      { ...live, storage: 'ide' as const, action: 'ide_tool' },
    ];
    const clients = ['desktop', 'ide', 'cli'] as const;
    expect(
      clients.map((storage) => observationFor({ storage, id: activeId }, observations)?.action),
    ).toEqual(['app_tool', 'ide_tool', undefined]);
  });

  it('keeps completion through a late database write until the transcript advances', async () => {
    const root = join(home, '.gemini', 'antigravity-cli');
    await transcript('antigravity-cli', finishedId, now - 10000);
    await mkdir(join(root, 'conversations'), { recursive: true });
    const db = join(root, 'conversations', finishedId + '.db');
    await copyFile('src/tests/fixtures/workspace-session-activity.db', db);
    await utimes(db, new Date(now), new Date(now));
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [observation(finishedId, 'completed', now - 8000)],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });
    const ref = { storage: 'cli', id: finishedId } as const;
    await expect(service.detail(ref)).resolves.toMatchObject({ session: { status: 'finished' } });
    await transcript('antigravity-cli', finishedId, now, 'New request');
    await expect(service.detail(ref)).resolves.toMatchObject({
      session: { status: 'recently-active' },
    });
  });

  it('resumes CLI sessions in the indexed project and falls back to live observations', () => {
    const project = join(home, 'project');
    const root = { storage: 'cli', dataDir: home, workspacePath: null } as const;
    const ref = { storage: root.storage, id: finishedId };
    const candidate = {
      ref,
      live: observation(finishedId, 'completed', now),
      local: {
        ...root,
        id: finishedId,
        updatedAt: now,
        transcriptPath: join(home, 'transcript.jsonl'),
        transcriptUpdatedAt: now,
      },
      indexed: {
        root,
        id: finishedId,
        title: null,
        workspacePath: project,
        updatedAt: now,
        parent: null,
        agent: null,
        state: null,
      },
      children: [],
    };
    const options = { workspaces: [], now, canResume: true };
    const row = projectSessionRow(candidate, options, null, null);
    expect([row.workspacePath, row.openAction]).toEqual([project, 'resume-cli']);
    const fallback = projectSessionRow(
      { ...candidate, indexed: { ...candidate.indexed, workspacePath: null } },
      options,
      null,
      null,
    );
    expect([fallback.workspacePath, fallback.openAction]).toEqual([home, 'resume-cli']);
  });

  it('lets completed persisted metrics replace an older live context and action', () => {
    const root = { storage: 'cli', dataDir: home, workspacePath: null } as const;
    const candidate = {
      ref: { storage: 'cli' as const, id: finishedId },
      live: {
        ...observation(finishedId, 'completed', now),
        context: { used: 100, limit: 1000, breakdown: [] },
        action: 'stale_tool',
      },
      local: {
        ...root,
        id: finishedId,
        updatedAt: now + 1,
        transcriptPath: join(home, 'transcript.jsonl'),
        transcriptUpdatedAt: now + 1,
      },
      indexed: undefined,
      children: [],
    };
    const row = projectSessionRow(candidate, { workspaces: [], now, canResume: true }, null, {
      context: { used: 900, limit: 2000, breakdown: [] },
      currentAction: 'persisted_tool',
      lastTool: null,
    });
    expect(row.context).toEqual({ used: 900, limit: 2000, breakdown: [] });
    expect(row.currentAction).toBe('persisted_tool');
  });

  it('keeps every earlier turn reachable across live appends', async () => {
    const router = createSessionActivityRouter(
      createSessionActivityService({
        home: () => home,
        workspaces: async () => [],
        prepareLive: async () => {},
        observations: async () => [],
        lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
        canResume: () => true,
        open: async () => {},
        now: () => now,
      }),
    );

    const ref = { storage: 'cli', id: activeId } as const;
    await transcript('antigravity-cli', activeId, now, 'First');
    const file = join(
      home,
      '.gemini',
      'antigravity-cli',
      'brain',
      activeId,
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    const lines = Array.from({ length: 64 }, (_, i) =>
      JSON.stringify({ type: 'USER_INPUT', content: 'prompt ' + (i + 2), step_index: i + 1 }),
    );
    await appendFile(file, lines.join('\n') + '\n');
    let page = await call(router.detail, ref);
    expect(page?.nextTurn).toBe(56);
    const turns = page?.turns ?? [];
    await appendFile(
      file,
      JSON.stringify({ type: 'USER_INPUT', content: 'Newest', step_index: 65 }) + '\n',
    );
    while (page?.nextTurn) {
      const beforeTurn: number = page.nextTurn;
      page = await call(router.detail, { ...ref, beforeTurn });
      expect(page?.turns.at(-1)?.number).toBe(beforeTurn - 1);
      turns.unshift(...(page?.turns ?? []));
    }
    expect(turns.map((turn) => turn.number)).toEqual(Array.from({ length: 65 }, (_, i) => i + 1));
    expect((await call(router.detail, ref))?.turns.at(-1)?.prompt).toBe('Newest');
  });

  it('includes indexed children beyond the old combined and index cutoffs', async () => {
    const router = createSessionActivityRouter(
      createSessionActivityService({
        home: () => home,
        workspaces: async () => [],
        prepareLive: async () => {},
        observations: async () => [],
        lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
        canResume: () => true,
        open: async () => {},
        now: () => now,
      }),
    );

    const ref = { storage: 'cli', id: activeId } as const;
    const root = join(home, '.gemini', 'antigravity-cli');
    await transcript('antigravity-cli', activeId, now);
    const file = join(root, 'conversation_summaries.db');
    await copyFile('src/tests/fixtures/workspace-session-activity.db', file);
    const children = Array.from({ length: 130 }, (_, i) => ({
      id: randomUUID(),
      parent: activeId,
      modified: new Date(now - i * 1000).toISOString(),
      title: 'Child ' + i,
    }));
    const db = new Database(file);
    try {
      const index = sqliteTable('conversation_summaries', {
        id: text('conversation_id'),
        parent: text('parent_conversation_id'),
        modified: text('last_modified_time'),
        title: text('title'),
      });
      drizzle(db).insert(index).values(children).run();
    } finally {
      db.close();
    }
    for (const { id } of [children[12], children[129]]) {
      await transcript('antigravity-cli', id, now);
      await appendFile(
        join(root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl'),
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          step_index: 1,
          tool_calls: [{ name: 'read_file', args: {} }],
        }) + '\n',
      );
    }
    const result = await call(router.timeline, { ref });
    expect(result.steps.map((item) => item.agent).sort()).toEqual(['Child 12', 'Child 129']);
    expect(result.incomplete).toBe(true);
  }, 15000);

  it('resolves context only for the requested session’s indexed children', async () => {
    const root = join(home, '.gemini', 'antigravity-cli');
    const fixture = 'src/tests/fixtures/workspace-session-activity.db';
    const parentId = '53f35c8d-ade9-4b92-8a4e-cf7b997c672b';
    await mkdir(join(root, 'conversations'), { recursive: true });
    await copyFile(fixture, join(root, 'conversation_summaries.db'));
    const router = createSessionActivityRouter(
      createSessionActivityService({
        home: () => home,
        workspaces: async () => [],
        prepareLive: async () => {},
        observations: async () => [],
        lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
        canResume: () => true,
        open: async () => {},
        now: () => now,
      }),
    );
    const ref = { storage: 'cli', id: parentId } as const;
    expect((await call(router.detail, ref))?.contextAgents).toEqual([
      { id: finishedId, name: 'Synthetic indexed child' },
    ]);
    await expect(call(router.agentContext, { ref, agentId: finishedId })).resolves.toBeNull();
    await transcript('antigravity-cli', finishedId, now);
    await copyFile(fixture, join(root, 'conversations', `${finishedId}.db`));
    await expect(call(router.detail, ref)).resolves.toMatchObject({
      subagentMetrics: [
        {
          id: finishedId,
          name: 'Synthetic indexed child',
          context: { used: 2000, limit: 200000 },
          statistics: { totalTokens: 2100, requestCount: 1 },
        },
      ],
      subagentTotals: { count: 1, totalTokens: 2100, cacheHitPercent: 75 },
    });
    await expect(call(router.agentContext, { ref, agentId: finishedId })).resolves.toEqual({
      used: 2000,
      limit: 200000,
      breakdown: [{ key: 'group-0', kind: 'system-prompt', tokens: 2000 }],
    });
    await expect(
      call(router.agentContext, { ref: { ...ref, id: activeId }, agentId: finishedId }),
    ).resolves.toBeNull();
    await expect(call(router.timeline, { ref, agent: finishedId })).resolves.toMatchObject({
      incomplete: false,
      steps: [
        {
          ref: { storage: 'cli', id: finishedId },
          agent: 'Synthetic indexed child',
          step: { kind: 'generation', output: 100, firstTokenMs: 2000 },
        },
      ],
    });
    const logs = join(root, 'brain', finishedId, '.system_generated', 'logs');
    const calls = [
      ...Array.from({ length: 501 }, () => ({ name: 'read_file', args: {} })),
      { name: 'call_mcp_tool', args: {} },
    ];
    const fullTail = [
      { type: 'PLANNER_RESPONSE', step_index: 2, tool_calls: calls },
      ...calls.map(({ name }, index) => ({
        type: 'GENERIC',
        step_index: index + 3,
        content:
          name === 'call_mcp_tool'
            ? 'fixture-mcp-output'
            : `Created At: ${new Date(now).toISOString()}\nfixture-tool-output`,
      })),
    ];
    await writeFile(
      join(logs, 'transcript_full.jsonl'),
      fullTail.map((step) => JSON.stringify(step)).join('\n') + '\n',
    );
    let page = await call(router.timeline, { ref, agent: finishedId });
    expect(page.steps).toHaveLength(100);
    const allSteps = [...page.steps];
    while (page.nextStep) {
      expect(page.incomplete).toBe(false);
      expect(page.nextStep.stepId).toBe(page.steps.at(-1)?.step.id);
      page = await call(router.timeline, { ref, agent: finishedId, after: page.nextStep });
      allSteps.push(...page.steps);
      expect(allSteps.length).toBeLessThanOrEqual(503);
    }
    expect(page.incomplete).toBe(false);
    expect(allSteps).toHaveLength(503);
    expect(new Set(allSteps.map((item) => item.step.id)).size).toBe(503);
    expect(allSteps.some(({ step }) => step.kind === 'tool' && step.tool.kind === 'mcp')).toBe(
      true,
    );
    const mcpSteps = await call(router.timeline, { ref, agent: finishedId, kind: 'mcp' });
    expect(mcpSteps).toMatchObject({
      incomplete: false,
      steps: [
        {
          ref: { storage: 'cli', id: finishedId },
          step: {
            kind: 'tool',
            tool: { id: 'step-2-tool-501', kind: 'mcp', outputRecorded: true },
          },
        },
      ],
    });
    await expect(
      call(router.toolPreview, {
        ref: { storage: 'cli', id: finishedId },
        toolId: 'step-2-tool-501',
      }),
    ).resolves.toEqual({ state: 'available', text: 'fixture-mcp-output' });
    await expect(
      call(router.timeline, { ref, agent: finishedId, kind: 'generation' }),
    ).resolves.toMatchObject({ incomplete: false, steps: [{ step: { kind: 'generation' } }] });
    await expect(
      call(router.timeline, { ref: { ...ref, id: activeId }, agent: finishedId }),
    ).resolves.toEqual({ steps: [], incomplete: false });
  });

  it('reads usage without transcripts and uses a redacted title from a mirrored transcript', async () => {
    const fixture = 'src/tests/fixtures/workspace-session-activity.db';
    const scanTime = Date.parse('2025-01-03T00:00:00Z');
    const timestamp = new Date(scanTime);
    for (const product of ['antigravity', 'antigravity-cli', 'antigravity-ide']) {
      const directory = join(home, '.gemini', product, 'conversations');
      await mkdir(directory, { recursive: true });
      const id = product === 'antigravity-ide' ? activeId : finishedId;
      const file = join(directory, `${id}.db`);
      await copyFile(fixture, file);
      await utimes(file, timestamp, timestamp);
    }
    await transcript(
      'antigravity-cli',
      finishedId,
      scanTime,
      '<USER_REQUEST>\nReview the current release. Bearer synthetic-secret\nMore private detail.\n</USER_REQUEST>',
    );
    const router = createSessionActivityRouter(
      createSessionActivityService({
        home: () => home,
        workspaces: async () => [],
        prepareLive: async () => {},
        observations: async () => [],
        lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
        canResume: () => true,
        open: async () => {},
        now: () => scanTime,
      }),
    );
    const snapshot = await call(router.nativeTraffic, undefined);
    expect(snapshot.asOf).toBe(scanTime);
    expect(snapshot.incomplete).toBe(false);
    expect(snapshot.sessionTitles).toEqual({
      [finishedId]: 'Review the current release. Bearer [REDACTED]',
    });
    expect(
      snapshot.records.map(({ storage, input, cache, output }) => ({
        storage,
        input,
        cache,
        output,
      })),
    ).toEqual([
      { storage: 'desktop', input: 2000, cache: 1500, output: 100 },
      { storage: 'ide', input: 2000, cache: 1500, output: 100 },
    ]);
    expect(new Set(snapshot.records.map(({ id }) => id)).size).toBe(2);
    expect(
      await readFile(join(home, '.gemini', 'antigravity', 'conversations', `${finishedId}.db`)),
    ).toEqual(await readFile(fixture));
  });

  it('covers the selected native usage window even when it has more than 120 databases', async () => {
    const fixture = 'src/tests/fixtures/workspace-session-activity.db';
    const scanTime = Date.parse('2025-01-03T00:00:00Z');
    const dataDir = join(home, '.gemini', 'antigravity-cli');
    const directory = join(dataDir, 'conversations');
    await mkdir(directory, { recursive: true });
    for (let offset = 0; offset < 121; offset++) {
      await copyFile(fixture, join(directory, `${randomUUID()}.db`));
    }
    const snapshot = await readNativeTrafficSnapshot(
      [{ storage: 'cli', dataDir, workspacePath: null }],
      scanTime,
    );
    expect(snapshot.records).toHaveLength(121);
    expect(
      snapshot.records.every(
        ({ storage, input, cache, output }) =>
          storage === 'cli' && input === 2000 && cache === 1500 && output === 100,
      ),
    ).toBe(true);
    expect(snapshot.incomplete).toBe(false);
  });

  it('discovers a CLI conversation before its summary and transcript exist, then displays its request title', async () => {
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });
    expect((await service.list()).sessions).toEqual([]);

    const database = join(home, '.gemini', 'antigravity-cli', 'conversations', waitingId + '.db');
    await mkdir(dirname(database), { recursive: true });
    await writeFile(database, 'SQLite format 3\0');
    await utimes(database, new Date(now - 60_000), new Date(now - 60_000));
    await writeFile(database + '-wal', '');
    await utimes(database + '-wal', new Date(now), new Date(now));

    const ref = { storage: 'cli', id: waitingId } as const;
    expect((await service.list()).sessions).toMatchObject([
      {
        ref,
        status: 'recently-active',
        updatedAt: now - 60_000,
        openAction: null,
      },
    ]);
    expect(await service.detail(ref)).toMatchObject({ session: { ref }, turns: [] });

    await transcript(
      'antigravity-cli',
      waitingId,
      now - 30_000,
      '<USER_REQUEST>Review the current release.</USER_REQUEST>\n<ADDITIONAL_METADATA>Client metadata</ADDITIONAL_METADATA>',
    );
    expect((await service.list()).sessions).toMatchObject([
      { ref, title: 'Review the current release.', updatedAt: now - 30_000 },
    ]);
    expect(await service.detail(ref)).toMatchObject({
      turns: [{ prompt: 'Review the current release.' }],
    });
    await writeFile(database + '-wal', Buffer.alloc(64));
    await utimes(database + '-wal', new Date(now - 1000), new Date(now - 1000));
    expect((await service.list()).sessions).toMatchObject([
      { ref, title: 'Review the current release.', updatedAt: now - 1000 },
    ]);
  });

  it('makes history searchable before reading its metrics and then updates the same row', async ({
    onTestFinished,
  }) => {
    const ids = Array.from({ length: 24 }, () => randomUUID());
    await Promise.all(ids.map((id, index) => transcript('antigravity-cli', id, now - index)));
    const older = now - 300_000;
    await transcript('antigravity-cli', finishedId, older, 'Older request');
    const database = join(home, '.gemini', 'antigravity-cli', 'conversations', finishedId + '.db');
    await mkdir(dirname(database), { recursive: true });
    await copyFile('src/tests/fixtures/workspace-session-activity.db', database);
    await utimes(database, new Date(older), new Date(older));
    const recentDatabase = join(dirname(database), ids[0] + '.db');
    await copyFile(database, recentDatabase);
    await utimes(recentDatabase, new Date(now), new Date(now));
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });
    const reads = vi.spyOn(transcripts, 'readTranscriptStepsIncremental');
    const first = await service.listPage({ index: 0, cancel: false });
    const { scanId } = first;
    onTestFinished(async () => {
      reads.mockRestore();
      await service.listPage({ scanId, index: 0, cancel: true });
    });
    const rows = [...first.sessions];
    let page = first;
    while (!page.initialComplete) {
      page = await service.listPage({ scanId, index: page.index + 1, cancel: false });
      rows.push(...page.sessions);
    }
    expect(rows).toHaveLength(25);
    expect(rows.find(({ ref }) => ref.id === ids[0])).toMatchObject({
      title: 'Synthetic session',
      context: { used: 2000, limit: 200000 },
    });
    const ref = { storage: 'cli', id: finishedId };
    expect(rows.at(-1)).toMatchObject({ ref, context: null });
    expect(reads.mock.calls.some(([file]) => file.includes(finishedId))).toBe(false);
    const update = await service.listPage({ scanId, index: page.index + 1, cancel: false });
    expect(update).toMatchObject({
      initialComplete: true,
      sessions: [{ ref, title: 'Older request', context: { used: 2000, limit: 200000 } }],
    });
    expect(reads.mock.calls.some(([file]) => file.includes(finishedId))).toBe(true);
  });

  it('returns session rows through ordered pages and releases cancelled scans', async () => {
    const ids = Array.from({ length: 13 }, () => randomUUID());
    await Promise.all(ids.map((id, index) => transcript('antigravity-cli', id, now - index)));
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });

    const first = await service.listPage({ index: 0, cancel: false });
    expect(first).toMatchObject({ index: 0, done: false, pending: false });
    expect(first.sessions).toHaveLength(12);
    const repeat = await service.listPage({ scanId: first.scanId, index: 0, cancel: false });
    expect(repeat).toEqual(first);

    const second = await service.listPage({ scanId: first.scanId, index: 1, cancel: false });
    expect(second.sessions).toHaveLength(1);
    expect(second.done).toBe(false);
    expect(second.watching).toBe(true);
    await expect(
      service.listPage({ scanId: first.scanId, index: 0, cancel: false }),
    ).rejects.toThrow('out of order');
    await expect(
      service.listPage({ scanId: first.scanId, index: 3, cancel: false }),
    ).rejects.toThrow('out of order');
    await expect(
      service.listPage({ scanId: first.scanId, index: 1, cancel: false }),
    ).resolves.toEqual(second);
    await expect(
      service.listPage({ scanId: first.scanId, index: 2, cancel: true }),
    ).resolves.toMatchObject({ done: true, watching: false, sessions: [] });

    const cancelled = await service.listPage({ index: 0, cancel: false });
    await expect(
      service.listPage({ scanId: cancelled.scanId, index: 0, cancel: true }),
    ).resolves.toMatchObject({ done: true, sessions: [] });
    await expect(
      service.listPage({ scanId: cancelled.scanId, index: 1, cancel: false }),
    ).rejects.toThrow('no longer available');
  });

  it('expires abandoned scans between pages but keeps a pending read alive until transport abort', async () => {
    await mkdir(join(home, '.gemini', 'antigravity-cli'), { recursive: true });
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => now,
    });
    const router = createSessionActivityRouter(service);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const abandoned = await call(router.listPage, { index: 0 });
      vi.advanceTimersByTime(60_001);
      await expect(
        service.listPage({ scanId: abandoned.scanId, index: 0, cancel: false }),
      ).rejects.toThrow('no longer available');
    } finally {
      vi.useRealTimers();
    }
    const { scanId } = await call(router.listPage, { index: 0 });
    const controller = new AbortController();
    const read = vi.spyOn(service, 'listPage');
    const pending = call(router.listPage, { scanId, index: 1 }, { signal: controller.signal });
    const failed = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    controller.abort();
    await failed;
    await expect(service.listPage({ scanId, index: 1, cancel: false })).rejects.toThrow(
      'no longer available',
    );
  });

  it('returns a newly created transcript through the active file watcher', async ({
    onTestFinished,
  }) => {
    await mkdir(join(home, '.gemini', 'antigravity-cli', 'brain'), { recursive: true });
    await mkdir(join(home, '.gemini', 'antigravity'), { recursive: true });
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [],
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => true,
      open: async () => {},
      now: () => Date.now(),
    });
    const initial = await service.listPage({ index: 0, cancel: false });
    expect(initial).toMatchObject({ watching: true, sessions: [] });
    const list = vi.spyOn(localSessions, 'listLocalActivitySessions');
    const index = vi.spyOn(sessionIndex, 'readActivityIndex');
    onTestFinished(async () => {
      list.mockRestore();
      index.mockRestore();
      await service.listPage({ scanId: initial.scanId, index: 0, cancel: true });
    });
    const scan = service.listPage({ scanId: initial.scanId, index: 1, cancel: false });
    const id = randomUUID();
    await writeFile(join(home, '.gemini', 'antigravity', 'conversation_summaries.db-shm'), '');
    await transcript('antigravity-cli', id, Date.now(), 'Live watcher session');
    const page = await scan;
    expect(page.sessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ref: { storage: 'cli', id }, title: 'Live watcher session' }),
      ]),
    );
    const firstRow = page.sessions.find((session) => session.ref.id === id);
    const nextPage = service.listPage({ scanId: page.scanId, index: 2, cancel: false });
    const transcriptPath = join(
      home,
      '.gemini',
      'antigravity-cli',
      'brain',
      id,
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    await appendFile(
      transcriptPath,
      `${JSON.stringify({ type: 'GENERIC', content: 'Live progress update', step_index: 1 })}\n`,
    );
    const updatedAt = Date.now() + 1000;
    await utimes(transcriptPath, new Date(updatedAt), new Date(updatedAt));
    const updatedPage = await nextPage;
    expect(updatedPage.sessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ref: { storage: 'cli', id }, updatedAt: expect.any(Number) }),
      ]),
    );
    expect(
      updatedPage.sessions.find((session) => session.ref.id === id)?.updatedAt,
    ).toBeGreaterThan(firstRow?.updatedAt ?? 0);
    const annotations = join(home, '.gemini', 'antigravity-cli', 'annotations');
    await mkdir(annotations);
    await writeFile(join(annotations, `${id}.pbtxt`), 'title: "Updated annotation"');
    const renamed = await service.listPage({ scanId: page.scanId, index: 3, cancel: false });
    expect(renamed.sessions.map((session) => session.title)).toEqual(['Updated annotation']);
    expect(list).not.toHaveBeenCalled();
    expect(index).not.toHaveBeenCalled();
    await writeFile(
      join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db-wal'),
      'frame',
    );
    await vi.waitFor(() => expect(index).toHaveBeenCalled());
    expect(index.mock.calls.map(([root]) => root.storage)).toEqual(['cli']);
    expect(list).not.toHaveBeenCalled();
  });

  it('prioritizes actionable sessions and expires completed sessions by completion instead of idle polling', async () => {
    await Promise.all([
      transcript('antigravity-cli', waitingId, now - 1200),
      transcript('antigravity', activeId, now - 500),
      transcript('antigravity-cli', finishedId, now - 4100),
    ]);
    const launch = vi.fn(async () => {});
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: async () => [
        observation(waitingId, 'waiting', now - 1200),
        {
          ...observation(finishedId, 'completed', now - 2500),
          accountEmail: null,
          accountObservedAt: null,
          accountObservations: [],
        },
        observation(archivedId, 'completed', now - 25 * 60 * 60 * 1000),
      ],
      lastLoginEmails: async () => ({
        desktop: 'desktop@example.com',
        ide: null,
        cli: 'latest-cli@example.com',
      }),
      canResume: () => true,
      open: launch,
      now: () => now,
    });

    const { sessions } = await service.list();
    expect(sessions.map(({ ref, status, openAction }) => [ref.id, status, openAction])).toEqual([
      [waitingId, 'awaiting-confirmation', null],
      [activeId, 'recently-active', null],
      [finishedId, 'finished', 'resume-cli'],
    ]);
    expect(sessions[0]?.account).toBe('second@example.com');
    expect(sessions[0]?.accountSource).toBe('session');
    expect(sessions[1]?.client).toBe('app-or-ide');
    expect(sessions[1]).toMatchObject({
      account: 'desktop@example.com',
      accountSource: 'last-login',
    });
    expect(sessions[2]).toMatchObject({
      account: 'latest-cli@example.com',
      accountSource: 'last-login',
    });
    const desktopDetail = await service.detail({ storage: 'desktop', id: activeId });
    expect(desktopDetail?.session).toMatchObject({
      account: 'desktop@example.com',
      accountSource: 'last-login',
    });
    expect(desktopDetail?.turns.map(({ account }) => account)).toEqual([null]);
    await expect(service.open({ storage: 'cli', id: waitingId })).rejects.toThrow(
      'no supported open action',
    );
    await expect(
      call(createSessionActivityRouter(service).open, {
        storage: 'cli',
        id: finishedId,
        workspaceClient: 'app',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await service.open({ storage: 'cli', id: finishedId });
    expect(launch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ref: { storage: 'cli', id: finishedId },
        openAction: 'resume-cli',
      }),
    );
  });

  it('keeps the installed recorder intact when a smoke build omits its source', async () => {
    await mkdir(spool);
    const path = join(spool, 'record-session-activity.mjs');
    await writeFile(path, 'installed recorder');
    await registerLiveSessionActivity({
      home,
      spool,
      nodeExecutable: process.execPath,
      recorderSource: '',
    });
    expect(await readFile(path, 'utf8')).toBe('installed recorder');
  });

  it('adds its hooks without rewriting a pre-existing status line or replacing other hooks', async () => {
    const config = join(home, '.gemini', 'config');
    const cli = join(home, '.gemini', 'antigravity-cli');
    const hooks = join(config, 'hooks.json');
    const settings = join(cli, 'settings.json');
    await Promise.all([mkdir(cli, { recursive: true }), mkdir(config, { recursive: true })]);
    const userHooks = '{\n  // Keep this comment\n  "existing": {}\n}\n';
    const userSettings = '{"statusLine":{"command":"user-owned"},"other":true}\n';
    await Promise.all([writeFile(hooks, userHooks), writeFile(settings, userSettings)]);
    const options = { home, spool, nodeExecutable: process.execPath, recorderSource };
    await registerLiveSessionActivity(options);
    const registered = await readFile(hooks, 'utf8');
    expect(registered).toContain('// Keep this comment');
    expect(registered).toContain('"existing": {}');
    expect(registered).toContain('"PreInvocation"');
    expect(registered).toContain('"PreToolUse"');
    expect(await readFile(settings, 'utf8')).toBe(userSettings);
    await registerLiveSessionActivity(options);
    expect(await readFile(hooks, 'utf8')).toBe(registered);
  });

  it('upgrades its existing hook group and surfaces the tool before the transcript is written', async () => {
    const config = join(home, '.gemini', 'config');
    const hooks = join(config, 'hooks.json');
    await mkdir(config, { recursive: true });
    await writeFile(
      hooks,
      '{"antigravity-manager-session-activity":{"PostToolUse":[]},"external":{"enabled":false}}',
    );
    const options = { home, spool, nodeExecutable: process.execPath, recorderSource };
    await registerLiveSessionActivity(options);
    const upgraded: unknown = JSON.parse(await readFile(hooks, 'utf8'));
    expect(upgraded).toMatchObject({
      'antigravity-manager-session-activity': {
        PreToolUse: [{ matcher: '*', hooks: [{ type: 'command' }] }],
        PostToolUse: [],
      },
      external: { enabled: false },
    });
    const ref = { storage: 'cli', id: activeId } as const;
    const event = {
      conversationId: activeId,
      transcriptPath: join(
        home,
        '.gemini',
        'antigravity-cli',
        'brain',
        activeId,
        'transcript.jsonl',
      ),
      workspacePaths: [home],
      toolCall: { name: 'run_command', args: { CommandLine: 'DO-NOT-PERSIST' } },
      stepIdx: 5,
    };
    const script = join(spool, 'record-session-activity.mjs');
    const runHook = (name: string) =>
      runSessionActivityRecorder(script, name, spool, JSON.stringify(event));
    const service = createSessionActivityService({
      home: () => home,
      workspaces: async () => [],
      prepareLive: async () => {},
      observations: () => readSessionActivityLiveObservations(spool),
      lastLoginEmails: async () => ({ desktop: null, ide: null, cli: null }),
      canResume: () => false,
      open: async () => {},
      now: Date.now,
    });
    expect(await service.detail(ref)).toBeNull();
    expect(JSON.parse(await runHook('PreToolUse'))).toEqual({ decision: 'allow' });
    await runSessionActivityRecorder(
      script,
      'statusLine',
      spool,
      JSON.stringify({ conversation_id: activeId, cwd: home, agent_state: 'tool_use' }),
    );
    expect(await service.detail(ref)).toMatchObject({
      session: { ref, status: 'running', currentAction: 'run_command' },
      liveTool: { label: 'run_command', observedAt: expect.any(Number) },
      turns: [],
    });
    expect(await readFile(join(spool, `cli.${activeId}.hook.json`), 'utf8')).not.toContain(
      'DO-NOT-PERSIST',
    );
    expect(JSON.parse(await runHook('PostToolUse'))).toEqual({});
    expect(await service.detail(ref)).toMatchObject({
      session: { status: 'running', currentAction: 'background' },
      liveTool: null,
    });
  });

  it('records CLI status, context and subagents while omitting conversation and tool payloads', async () => {
    await mkdir(spool);
    const script = join(home, 'test-recorder.mjs');
    await writeFile(script, recorderSource);
    await runSessionActivityRecorder(
      script,
      'statusLine',
      spool,
      JSON.stringify({
        conversation_id: waitingId,
        cwd: home,
        tool_confirmation_pending: true,
        agent_state: 'tool_use',
        email: 'Second@example.com',
        context_window: { context_window_size: 200000, used_percentage: 20 },
        subagents: [{ name: 'Review', role: 'Reviewer', status: 'running' }],
        lastUserInput: 'DO-NOT-PERSIST',
        toolCall: { args: 'DO-NOT-PERSIST' },
      }),
    );

    const [observed] = await readSessionActivityLiveObservations(spool);
    expect(observed).toMatchObject({
      conversationId: waitingId,
      storage: 'cli',
      state: 'waiting',
      accountEmail: 'second@example.com',
      context: { used: 40000, limit: 200000 },
      subagents: [{ name: 'Review', role: 'Reviewer', status: 'running' }],
    });
    const snapshot = await readFile(join(spool, `cli.${waitingId}.status.json`), 'utf8');
    expect(snapshot).not.toContain('DO-NOT-PERSIST');
    const [stale] = await readSessionActivityLiveObservations(spool, Date.now() + 3 * 60_000);
    expect(stale).toMatchObject({
      state: null,
      accountEmail: 'second@example.com',
      subagents: null,
    });
  });
});
