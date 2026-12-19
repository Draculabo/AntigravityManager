import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { call } from '@orpc/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import recorderSource from 'virtual:session-activity-recorder';
import {
  readSessionActivityLiveObservations,
  type SessionActivityLiveObservation,
} from '@/modules/workspace/session-activity/live-observations';
import { registerLiveSessionActivity } from '@/modules/workspace/session-activity/live-registration';
import { projectSessionRow } from '@/modules/workspace/session-activity/session-rows';
import { createSessionActivityRouter } from '@/modules/workspace/session-activity/router';
import { createSessionActivityService } from '@/modules/workspace/session-activity/service';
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
    const allSteps = await call(router.timeline, { ref, agent: finishedId });
    expect(allSteps.incomplete).toBe(true);
    expect(allSteps.steps).toHaveLength(500);
    expect(
      allSteps.steps.every(({ step }) => step.kind === 'tool' && step.tool.kind === 'tool'),
    ).toBe(true);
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
