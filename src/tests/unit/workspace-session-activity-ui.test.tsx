// @vitest-environment happy-dom
import { MessageChannel } from 'node:worker_threads';
import '@testing-library/jest-dom/vitest';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/message-port';
import type { RouterClient } from '@orpc/server';
import { RPCHandler } from '@orpc/server/message-port';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/localization/en';
import ja from '@/localization/ja';
import type {
  SessionActivityDetail,
  SessionActivityListPage,
  SessionActivityRow,
} from '@/modules/workspace/session-activity/contracts';
import type { createSessionActivityRouter } from '@/modules/workspace/session-activity/router';
import { SessionActivityProgress } from '@/modules/workspace/session-activity/components/SessionActivityProgress';
import { SessionActivityView } from '@/modules/workspace/session-activity/SessionActivityView';
import { Route as WorkspacesRoute } from '@/routes/workspaces';

const transport = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  agentContext: vi.fn(),
  timeline: vi.fn(),
  toolPreview: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      workspace: { sessionActivity: transport },
    },
  },
}));
vi.mock('@/modules/workspace/components/WorkspacesView', () => ({
  WorkspacesView: () => <p>Workspace profiles fixture</p>,
}));

const awaiting: SessionActivityRow = {
  ref: { storage: 'ide', id: 'aaaaaaaa-bbbb-4ccc-addd-eeeeeeeeeeee' },
  client: 'ide',
  title: 'Confirm a test command',
  workspacePath: '/projects/demo',
  workspaceName: 'Demo',
  account: 'dev@example.test',
  accountSource: 'session',
  updatedAt: Date.UTC(2026, 10, 27),
  status: 'awaiting-confirmation',
  currentAction: 'Run the test suite',
  context: {
    used: 20_000,
    limit: 100_000,
    breakdown: [
      { key: 'system', kind: 'system-prompt', tokens: 200 },
      { key: 'client', kind: 'client', label: 'User Messages', tokens: 100 },
    ],
  },
  activeSubagents: 1,
  openAction: 'open-workspace',
};

const running: SessionActivityRow = {
  ...awaiting,
  ref: { storage: 'cli', id: 'ffffffff-bbbb-4ccc-addd-eeeeeeeeeeee' },
  client: 'cli',
  title: 'Finish CLI work',
  account: null,
  accountSource: null,
  workspaceName: null,
  status: 'running',
  currentAction: null,
  activeSubagents: null,
  context: null,
  openAction: 'resume-cli',
};

const detail: SessionActivityDetail = {
  session: awaiting,
  overview: {
    compactions: 6,
    costUsd: 2.4,
    compactedPending: true,
    preCompactPercent: 90,
    modelContexts: [
      {
        key: 'planner:argon',
        role: 'planner',
        shortName: 'Argon',
        usedTokens: 20_000,
        maxTokens: 100_000,
        compactions: 6,
        isCurrent: true,
      },
      {
        key: 'execution:hydrogen',
        role: 'execution',
        shortName: 'Hydrogen',
        usedTokens: 12_000,
        maxTokens: 100_000,
        compactions: 0,
        isCurrent: false,
      },
    ],
    contextInput: { cached: 16000, newInput: 4000 },
    progress: {
      elapsedMs: 38000,
      checklist: { completed: 1, total: 2 },
      tasks: [
        { title: 'Read the release checklist', status: 'complete' },
        { title: 'Verify the changes', status: 'running' },
      ],
    },
    statistics: {
      turnCount: 12,
      stepCount: 48,
      requestCount: 21,
      toolCount: 18,
      totalTokens: 120000,
      usageSource: 'mixed',
      cacheReadTokens: 73500,
      cacheHitPercent: 70,
      latestTps: 35,
      tps: 45,
      peakTps: 80,
      avgTtftMs: 2000,
      modelTimeMs: 22000,
      toolTimeMs: 8000,
    },
  },
  contextAgents: [],
  subagentTotals: {
    count: 1,
    totalTokens: 1500,
    cacheHitPercent: 75,
    requestCount: 2,
    toolCount: 3,
    costUsd: 0.05,
  },
  subagents: [{ name: 'Reviewer', role: null, status: 'running' }],
  turns: [
    {
      number: 1,
      prompt: 'Check the project',
      response: 'I checked the project.',
      account: 'former@example.test',
      input: 200,
      output: 20,
      cache: 1,
      tokensPerSecond: 21,
      firstTokenMs: 140,
      tools: [
        {
          id: 'step-1-tool-0',
          label: 'read_project',
          kind: 'mcp',
          description: null,
          startedAt: '2026-11-27T00:00:00.000Z',
          completedAt: '2026-11-27T00:00:00.250Z',
          durationMs: 250,
          outputRecorded: true,
        },
      ],
    },
  ],
};

async function renderActivity(view: ReactNode = <SessionActivityView />, lng = 'en') {
  const language = createInstance();
  await language.init({ lng, resources: { en: { translation: en }, ja: { translation: ja } } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nextProvider i18n={language}>
      <QueryClientProvider client={queryClient}>{view}</QueryClientProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  delete (transport as { listPage?: unknown }).listPage;
  transport.list.mockResolvedValue({ sessions: [awaiting, running] });
  transport.detail.mockResolvedValue(detail);
  transport.timeline.mockResolvedValue({
    incomplete: false,
    steps: [
      {
        ref: awaiting.ref,
        agent: null,
        step: { id: 'tool:1:0', occurredAt: null, kind: 'tool', tool: detail.turns[0].tools?.[0] },
      },
    ],
  });
  transport.toolPreview.mockResolvedValue({ state: 'available', text: 'Fixture output preview' });
  transport.open.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('Workspace session activity', () => {
  it('loads older turns and steps only on request and keeps the first page visible', async () => {
    const newest = { ...detail.turns[0], number: 2, prompt: 'Latest question' };
    const earlier = { ...detail.turns[0], number: 1, prompt: 'Earlier question' };
    transport.detail.mockImplementation(({ beforeTurn }) =>
      beforeTurn ? { ...detail, turns: [earlier] } : { ...detail, turns: [newest], nextTurn: 2 },
    );
    const cursor = { sessionId: awaiting.ref.id, stepId: 'tool:2:0' };
    transport.timeline.mockImplementation(({ after }) => ({
      incomplete: false,
      nextStep: after ? undefined : cursor,
      steps: [
        {
          ref: awaiting.ref,
          agent: null,
          step: {
            id: after ? 'tool:1:0' : cursor.stepId,
            occurredAt: null,
            kind: 'tool',
            tool: { ...detail.turns[0].tools?.[0], label: after ? 'Earlier tool' : 'Latest tool' },
          },
        },
      ],
    }));
    await renderActivity();
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Conversation' }), { button: 0 });
    expect(await screen.findByText('Latest question')).toBeVisible();
    expect(screen.queryByText('Earlier question')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Load older records' }));
    expect(await screen.findByText('Earlier question')).toBeVisible();
    expect(screen.getByText('Latest question')).toBeVisible();
    expect(transport.detail).toHaveBeenLastCalledWith({ ...awaiting.ref, beforeTurn: 2 });
    expect(screen.queryByRole('button', { name: 'Load older records' })).toBeNull();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Execution log' }), { button: 0 });
    fireEvent.click(await screen.findByRole('button', { name: 'Load older records' }));
    expect(await screen.findByText('MCP · Earlier tool')).toBeVisible();
    expect(screen.getByText('MCP · Latest tool')).toBeVisible();
    expect(transport.timeline).toHaveBeenLastCalledWith({
      ref: awaiting.ref,
      agent: undefined,
      after: cursor,
    });
    expect(screen.queryByRole('button', { name: 'Load older records' })).toBeNull();
  });

  it('releases a scan whose first page arrives after unmount', async () => {
    const scanId = '11111111-2222-4333-8444-555555555555';
    const first = Promise.withResolvers<SessionActivityListPage>();
    const listPage = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    Object.assign(transport, { listPage });
    const view = await renderActivity();
    await waitFor(() => expect(listPage).toHaveBeenCalledOnce());
    view.unmount();
    first.resolve({
      scanId,
      index: 0,
      pending: false,
      done: false,
      watching: true,
      asOf: awaiting.updatedAt,
      sessions: [awaiting],
    });
    await waitFor(() => expect(listPage).toHaveBeenCalledWith({ scanId, index: 0, cancel: true }));
    expect(listPage).toHaveBeenCalledTimes(2);
    expect(transport.detail).not.toHaveBeenCalled();
  });

  it('keeps the selected session while streamed pages append and refreshes its detail', async () => {
    const scanId = '11111111-2222-4333-8444-555555555555';
    let resolveNextPage: ((page: unknown) => void) | undefined;
    let resolveStream: ((page: unknown) => void) | undefined;
    const nextPage = new Promise((resolve) => {
      resolveNextPage = resolve;
    });
    const listPage = vi.fn(async (input: { scanId?: string; index: number; cancel?: boolean }) => {
      if (input.cancel) {
        resolveStream?.({
          scanId,
          index: input.index,
          pending: false,
          done: true,
          watching: false,
          sessions: [],
        });
        return {
          scanId,
          index: input.index,
          pending: false,
          done: true,
          watching: false,
          sessions: [],
        };
      }
      if (!input.scanId) {
        return {
          scanId,
          index: 0,
          pending: false,
          done: false,
          watching: true,
          sessions: [awaiting],
        };
      }
      if (input.index === 1) {
        return nextPage;
      }
      return new Promise((resolve) => {
        resolveStream = resolve;
      });
    });
    Object.assign(transport, { listPage });
    await renderActivity();
    const selected = await screen.findByRole('button', { name: /Confirm a test command/ });
    expect(screen.getByText('Finding local sessions…')).toBeVisible();
    fireEvent.click(selected);
    const panel = await screen.findByRole('region', { name: 'Session details' });
    expect(within(panel).getByText('Awaiting confirmation')).toBeVisible();

    const updated = {
      ...awaiting,
      title: 'Updated live session',
      updatedAt: awaiting.updatedAt + 1000,
    };
    resolveNextPage?.({
      scanId,
      index: 1,
      pending: false,
      done: false,
      watching: true,
      sessions: [updated, running],
      initialComplete: true,
    });
    expect(await screen.findByRole('button', { name: /Updated live session/ })).toBeVisible();
    expect(screen.queryByText('Finding local sessions…')).toBeNull();
    expect(within(panel).getByText('Awaiting confirmation')).toBeVisible();

    const detailCalls = transport.detail.mock.calls.length;
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    try {
      await waitFor(() => expect(transport.detail.mock.calls.length).toBeGreaterThan(detailCalls));
    } finally {
      focusManager.setFocused(undefined);
    }
    await waitFor(() => expect(resolveStream).toBeDefined());
    cleanup();
    expect(listPage.mock.calls.filter(([input]) => input.cancel)).toEqual([
      [{ scanId, index: 0, cancel: true }],
    ]);
  });

  it('translates a retry reason using the active language', async () => {
    const language = createInstance();
    await language.init({
      lng: 'ja',
      resources: { en: { translation: en }, ja: { translation: ja } },
    });
    render(
      <I18nextProvider i18n={language}>
        <SessionActivityProgress
          detail={{
            ...detail,
            session: running,
            turns: [],
            overview: {
              compactions: null,
              statistics: null,
              progress: {
                elapsedMs: null,
                tasks: [],
                phase: 'retrying',
                retryCount: 1,
                retryReason: 'timeout',
              },
            },
          }}
        />
      </I18nextProvider>,
    );
    expect(screen.getByText('リクエストがタイムアウトしました')).toBeVisible();
    await language.changeLanguage('en');
    expect(await screen.findByText('Request timeout')).toBeVisible();
  });

  it('shows the context and session totals beside a collapsible task summary', async () => {
    await renderActivity();
    const statistics = await screen.findByRole('region', { name: 'Session statistics' });
    expect(within(statistics).getByText('120K')).toBeVisible();
    expect(
      within(statistics).getByText('Includes provisional tokens from the transcript'),
    ).toBeVisible();
    expect(within(statistics).getByText('Requests').nextElementSibling).toHaveTextContent('21');
    expect(within(statistics).getByText('$2.40')).toBeVisible();
    expect(within(statistics).getByText('Subagent summary (1)')).toBeVisible();
    expect(within(statistics).getByText('$2.45')).toBeVisible();
    expect(within(statistics).getByText('70%')).toBeVisible();
    fireEvent.click(within(statistics).getByText('More statistics'));
    expect(within(statistics).getByText('73,500')).toBeVisible();
    const context = screen.getByRole('region', { name: 'Context window' });
    expect(within(context).getAllByText('Compactions: 6', { exact: false })).toHaveLength(2);
    expect(within(context).getByText('About 20% used')).toBeVisible();
    expect(within(context).getByText('Before compaction 90%', { exact: false })).toBeVisible();
    expect(within(context).getByText('Hydrogen · Execution')).toBeVisible();
    expect(within(context).getByText('Cached context')).toBeVisible();
    expect(within(context).getByText('16,000')).toBeVisible();
    expect(within(context).getByText('4,000')).toBeVisible();
    const title = screen.getByText('Awaiting confirmation · Run the test suite');
    const summary = title.closest('summary');
    if (!summary) {
      throw new Error('Expected the current action in the task summary');
    }
    expect(summary.closest('details')).not.toHaveAttribute('open');
    expect(within(summary).getByText('1 / 2')).toBeVisible();
    fireEvent.click(summary);
    expect(screen.getByText('Verify the changes')).toBeVisible();
  });

  it('translates known context categories and shows client labels as recorded', async () => {
    await renderActivity(<SessionActivityView />, 'ja');
    expect(await screen.findByText('システムプロンプト')).toBeVisible();
    expect(screen.getByText('User Messages')).toBeVisible();
  });

  it('shows live tool steps without a checklist and stops showing them as running after completion', async () => {
    const session = { ...awaiting, status: 'running', currentAction: 'run_command' } as const;
    const activeDetail = {
      ...detail,
      session,
      turns: [
        {
          ...detail.turns[0],
          tools: [
            {
              id: 'step-1-tool-1',
              label: 'run_command',
              kind: 'tool',
              description: null,
              startedAt: '2026-11-27T00:00:02.000Z',
              completedAt: null,
              durationMs: null,
              outputRecorded: false,
            },
          ],
        },
      ],
      overview: {
        statistics: null,
        compactions: null,
        progress: {
          elapsedMs: 38_000,
          turnInFlight: true,
          phase: 'tool',
          phaseDetail: 'npm test',
          toolCount: 2,
          tasks: [],
          recentActivity: [
            { id: 'step-1-tool-0', label: 'main.ts', status: 'complete', durationMs: 400 },
            { id: 'step-1-tool-1', label: 'npm test', status: 'running', durationMs: null },
          ],
        },
      },
    } satisfies SessionActivityDetail;
    transport.list.mockResolvedValue({ sessions: [session] });
    transport.detail.mockResolvedValue(activeDetail);
    await renderActivity();
    const headline = await screen.findByText('Executing npm test');
    const summary = headline.closest('summary');
    if (!summary) {
      throw new Error('Expected the command in the progress summary');
    }
    const progress = summary.parentElement;
    if (!progress) {
      throw new Error('Expected an expandable progress panel');
    }
    expect(progress).toHaveAttribute('open');
    expect(within(progress).getByText('2 tool calls')).toBeVisible();
    expect(within(progress).getByText('Elapsed 0:38')).toBeVisible();
    const trail = within(progress).getByRole('list', { name: 'Recent steps' });
    expect(within(trail).getByText('0.4 sec')).toBeVisible();
    expect(within(trail).getByText('In progress')).toBeVisible();

    const finished = { ...session, status: 'finished' } as const;
    transport.list.mockResolvedValue({ sessions: [finished] });
    transport.detail.mockResolvedValue({ ...activeDetail, session: finished });
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    try {
      await waitFor(() => expect(within(progress).getByText('Finished')).toBeVisible());
      expect(progress).not.toHaveAttribute('open');
      expect(within(progress).queryByText('Elapsed 0:38')).not.toBeInTheDocument();
      fireEvent.click(summary);
      expect(within(progress).getByText('0.4 sec')).toBeVisible();
      expect(within(progress).queryByText('In progress')).not.toBeInTheDocument();
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it('shows an observed tool and child states before a transcript is written', async () => {
    const session = { ...awaiting, status: 'running', currentAction: 'read_file' } as const;
    transport.list.mockResolvedValue({ sessions: [session] });
    transport.detail.mockResolvedValue({
      ...detail,
      session,
      turns: [],
      overview: null,
      liveTool: { label: 'read_file', observedAt: Date.now() },
      subagents: [
        { name: 'Reviewer', role: null, status: 'running' },
        { name: 'Explorer', role: null, status: 'completed' },
      ],
    });
    await renderActivity();
    const progress = (await screen.findByText('Executing read_file')).closest('details');
    expect(progress).toHaveAttribute('open');
    if (!progress) {
      throw new Error('Expected live task progress');
    }
    const trail = within(progress).getByRole('list', { name: 'Recent steps' });
    expect(within(trail).getByText('read_file')).toBeVisible();
    expect(within(trail).getByText('In progress')).toBeVisible();
    const agents = within(progress).getByRole('region', { name: 'Subagents' });
    expect(within(agents).getByText('Reviewer').parentElement).toHaveTextContent('Running');
    expect(within(agents).getByText('Explorer').parentElement).toHaveTextContent('Completed');
    transport.timeline.mockResolvedValue({ incomplete: false, steps: [] });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Execution log' }), { button: 0 });
    const log = await screen.findByRole('region', { name: 'Execution log' });
    expect(within(log).getByText('Executing read_file')).toBeVisible();
    fireEvent.click(within(log).getByRole('button', { name: 'Model requests' }));
    expect(within(log).queryByText('Executing read_file')).toBeNull();
  });

  it('opens a model request and compares its streaming and end-to-end timings', async () => {
    transport.timeline.mockResolvedValue({
      incomplete: false,
      steps: [
        {
          ref: awaiting.ref,
          agent: null,
          step: {
            id: 'generation:85',
            occurredAt: null,
            kind: 'generation',
            model: 'Gemini Flash',
            tokensPerSecond: 127.2,
            firstTokenMs: 4532.0857,
            output: 746,
            failed: false,
            timing: {
              durationMs: 10398.3852,
              streamingMs: 5866.2995,
              streamingTokensPerSecond: 127.2,
              requestTokensPerSecond: 71.7,
            },
          },
        },
      ],
    });
    await renderActivity();
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Execution log' }), { button: 0 });
    const picker = await screen.findByRole('button', { name: 'Model requests' });
    fireEvent.click(picker);
    const table = await screen.findByRole('table', { name: 'Model requests' });
    const row = within(table).getByRole('button', { name: 'Gemini Flash' });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(within(table).getByRole('columnheader', { name: 'Generation speed' })).toBeVisible();
    expect(within(table).getByRole('cell', { name: '127.2 tok/s' })).toBeVisible();
    expect(within(table).getByRole('cell', { name: '10.4 sec' })).toBeVisible();
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(within(table).getByText('127.2 tok/s')).toBeVisible();
    expect(within(table).getByText('End-to-end speed').parentElement).toHaveTextContent(
      '71.7 tok/s',
    );
    expect(within(table).getByText('Generation time').nextElementSibling).toHaveTextContent(
      '5.87 sec',
    );
    expect(transport.timeline).toHaveBeenLastCalledWith({
      ref: awaiting.ref,
      agent: undefined,
      kind: 'generation',
    });
  });

  it('opens Workspaces on Session activity and lets the user switch to Workspace profiles', async () => {
    const Page = WorkspacesRoute.options.component;
    expect(Page).toBeDefined();
    if (!Page) {
      throw new Error('The Workspaces route has no component');
    }
    await renderActivity(<Page />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Session activity', 'Workspace profiles']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('button', { name: /Confirm a test command/ })).toBeVisible();
    fireEvent.mouseDown(tabs[1], { button: 0 });
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Workspace profiles fixture')).toBeVisible();
  });

  it('explains how to recover when the running main process predates the timeline', async () => {
    const { port1, port2 } = new MessageChannel();
    new RPCHandler({}).upgrade(port2);
    const oldMain = createORPCClient<RouterClient<ReturnType<typeof createSessionActivityRouter>>>(
      new RPCLink({ port: port1 }),
    );
    transport.timeline.mockImplementation(oldMain.timeline);
    try {
      await renderActivity();
      const tab = await screen.findByRole('tab', { name: 'Execution log' });
      fireEvent.mouseDown(tab, { button: 0 });
      expect(await screen.findByText(/Restart Manager to load it/)).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      expect(transport.timeline).toHaveBeenCalledTimes(1);
    } finally {
      port1.close();
      port2.close();
    }
  });

  it('distinguishes App navigation from opening the workspace in IDE for shared records', async () => {
    const shared: SessionActivityRow = {
      ...awaiting,
      client: 'app-or-ide',
      ref: { ...awaiting.ref, storage: 'desktop' },
    };
    transport.list.mockResolvedValue({ sessions: [shared] });
    transport.detail.mockResolvedValue({ ...detail, session: shared });
    await renderActivity();
    const action = await screen.findByRole('button', { name: 'Open in client' });
    fireEvent.keyDown(action, { key: 'ArrowDown' });
    expect(transport.open).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Antigravity App' }));
    await waitFor(() =>
      expect(transport.open).toHaveBeenLastCalledWith({ ...shared.ref, workspaceClient: 'app' }),
    );
    fireEvent.keyDown(action, { key: 'ArrowDown' });
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Open workspace in Antigravity IDE' }),
    );
    await waitFor(() =>
      expect(transport.open).toHaveBeenLastCalledWith({ ...shared.ref, workspaceClient: 'ide' }),
    );
  });

  it('finds a session by conversation ID and jumps to a matching AGY reply', async () => {
    await renderActivity();
    const listSearch = await screen.findByRole('textbox', { name: 'Search sessions' });
    fireEvent.change(listSearch, { target: { value: awaiting.ref.id.toUpperCase() } });
    expect(screen.queryByRole('button', { name: /Finish CLI work/ })).toBeNull();
    const panel = await screen.findByRole('region', { name: 'Session details' });
    fireEvent.mouseDown(await within(panel).findByRole('tab', { name: 'Conversation' }), {
      button: 0,
    });
    const search = await screen.findByRole('searchbox', { name: 'Search this conversation' });
    fireEvent.change(search, { target: { value: 'missing' } });
    expect(screen.getByText('No matches in the loaded conversation.')).toBeVisible();
    fireEvent.change(search, { target: { value: 'CHECKED THE' } });
    fireEvent.click(screen.getByRole('button', { name: /I checked the project/ }));
    expect(screen.getByRole('heading', { name: 'Turn 1' })).toHaveFocus();
  });

  it('filters execution steps by agent and keeps tool previews on the child conversation', async () => {
    const agent = { id: 'eeeeeeee-bbbb-4ccc-addd-eeeeeeeeeeee', name: 'Release reviewer' };
    const childRef = { ...awaiting.ref, id: agent.id };
    transport.detail.mockResolvedValue({ ...detail, contextAgents: [agent] });
    transport.timeline.mockResolvedValue({
      incomplete: false,
      steps: [
        {
          ref: childRef,
          agent: agent.name,
          step: {
            id: 'tool:1:1',
            occurredAt: 1,
            kind: 'tool',
            tool: detail.turns[0].tools?.[0],
          },
        },
        {
          ref: awaiting.ref,
          agent: null,
          step: {
            id: 'compaction:2',
            occurredAt: 0,
            kind: 'compaction',
          },
        },
      ],
    });
    await renderActivity();
    const tab = await screen.findByRole('tab', { name: 'Execution log' });
    expect(screen.queryByRole('tab', { name: 'Tool and MCP calls' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Execution timeline' })).toBeNull();
    expect(transport.timeline).not.toHaveBeenCalled();
    fireEvent.mouseDown(tab, { button: 0 });
    expect(await screen.findByText('Context compaction')).toBeVisible();
    fireEvent.click(screen.getByText('MCP · read_project'));
    expect(await screen.findByText('Fixture output preview')).toBeVisible();
    expect(transport.toolPreview).toHaveBeenCalledWith({ ref: childRef, toolId: 'step-1-tool-0' });

    const types = screen.getByRole('combobox', { name: 'Filter by step type' });
    fireEvent.keyDown(types, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: 'MCP' }));
    expect(await screen.findByText('MCP · read_project')).toBeVisible();
    expect(screen.queryByText('Context compaction')).toBeNull();
    expect(transport.timeline).toHaveBeenLastCalledWith({
      ref: awaiting.ref,
      agent: undefined,
      kind: 'mcp',
    });

    transport.timeline.mockResolvedValue({ incomplete: false, steps: [] });
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Filter by agent' }), {
      key: 'ArrowDown',
    });
    fireEvent.click(await screen.findByRole('option', { name: agent.name }));
    expect(await screen.findByText('No execution steps match the filters.')).toBeVisible();
    expect(transport.timeline).toHaveBeenLastCalledWith({
      ref: awaiting.ref,
      agent: agent.id,
      kind: 'mcp',
    });
  });

  it('shows the selected agent’s own context and restores the main agent context', async () => {
    const agent = { id: 'eeeeeeee-bbbb-4ccc-addd-eeeeeeeeeeee', name: 'Release reviewer' };
    transport.detail.mockResolvedValue({ ...detail, contextAgents: [agent] });
    transport.agentContext.mockResolvedValue({ used: 4_000, limit: 10_000, breakdown: [] });
    await renderActivity();

    const picker = await screen.findByRole('combobox', { name: 'Context source' });
    expect(picker).toHaveTextContent('Main agent');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20000');
    expect(transport.agentContext).not.toHaveBeenCalled();

    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: agent.name }));
    await waitFor(() => {
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4000');
    });
    expect(transport.agentContext).toHaveBeenCalledWith({ ref: awaiting.ref, agentId: agent.id });

    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: 'Main agent' }));
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20000');
  });

  it('explains missing statistics for a prompt without a recorded reply', async () => {
    transport.detail.mockResolvedValue({
      ...detail,
      overview: {
        ...detail.overview,
        statistics: { ...detail.overview?.statistics, requestCount: 0, totalTokens: 0 },
      },
      turns: [{ ...detail.turns[0], response: null, tools: [] }],
    });
    await renderActivity();
    const stats = await screen.findByRole('region', { name: 'Session statistics' });
    expect(within(stats).getByText('No reply in the local record yet.')).toBeVisible();
  });

  it('identifies AGY responses and explains when no reply was recorded', async () => {
    transport.detail.mockResolvedValue({
      ...detail,
      turns: [detail.turns[0], { ...detail.turns[0], number: 2, response: null }],
    });
    await renderActivity();
    const panel = await screen.findByRole('region', { name: 'Session details' });
    fireEvent.mouseDown(await within(panel).findByRole('tab', { name: 'Conversation' }), {
      button: 0,
    });
    expect(await within(panel).findByText('I checked the project.')).toBeVisible();
    expect(within(panel).getAllByText('AGY')).toHaveLength(2);
    expect(within(panel).getByText('No reply in the local record yet.')).toBeVisible();
  });

  it('shows an explicit missing-detail state for tool rows sent by an older main process', async () => {
    transport.timeline.mockResolvedValue({
      incomplete: false,
      steps: [
        {
          ref: awaiting.ref,
          agent: null,
          step: {
            id: 'tool:1:0',
            occurredAt: null,
            kind: 'tool',
            tool: { label: 'read_file', kind: 'tool' },
          },
        },
      ],
    });
    await renderActivity();
    const panel = await screen.findByRole('region', { name: 'Session details' });
    fireEvent.mouseDown(await within(panel).findByRole('tab', { name: 'Execution log' }), {
      button: 0,
    });
    fireEvent.click(await within(panel).findByText('read_file'));
    expect(within(panel).queryAllByText(/NaN|^Started$|^Completed$|^Duration$/)).toEqual([]);
    expect(within(panel).getByText('No further details were recorded.')).toBeVisible();
  });

  it('picks up newly created sessions and execution steps while the window is unfocused', async () => {
    await renderActivity();
    fireEvent.click(await screen.findByRole('button', { name: /Confirm a test command/ }));
    const panel = await screen.findByRole('region', { name: 'Session details' });
    fireEvent.mouseDown(await within(panel).findByRole('tab', { name: 'Execution log' }), {
      button: 0,
    });
    await within(panel).findByText('MCP · read_project');
    focusManager.setFocused(false);
    try {
      const next = {
        ...awaiting,
        ref: { ...awaiting.ref, id: 'aaaaaaaa-bbbb-4ccc-addd-eeeeeeffffff' },
        title: 'New background session',
      };
      transport.list.mockResolvedValue({ sessions: [next, awaiting, running] });
      transport.timeline.mockResolvedValue({
        incomplete: false,
        steps: [
          {
            ref: awaiting.ref,
            agent: null,
            step: {
              id: 'tool:7:0',
              occurredAt: null,
              kind: 'tool',
              tool: {
                ...detail.turns[0].tools?.[0],
                id: 'step-7-tool-0',
                label: 'new_background_tool',
              },
            },
          },
        ],
      });
      expect(
        await screen.findByRole('button', { name: /New background session/ }, { timeout: 5500 }),
      ).toBeVisible();
      expect(
        await within(panel).findByText('MCP · new_background_tool', {}, { timeout: 4000 }),
      ).toBeVisible();
    } finally {
      focusManager.setFocused(undefined);
    }
  }, 9000);

  it('renders pending activity first, loads details, and only opens on the explicit action', async () => {
    await renderActivity();
    const sessions = await screen.findByRole('region', { name: 'Sessions' });
    const rows = within(sessions).getAllByRole('button');
    expect(rows[0]).toHaveTextContent('Awaiting confirmation');
    expect(rows[0]).toHaveTextContent('Context 20%');
    expect(within(sessions).getByRole('heading', { name: /Account unknown/ })).toBeVisible();
    const panel = screen.getByRole('region', { name: 'Session details' });
    expect(
      await within(panel).findByRole('progressbar', { name: 'Context window' }),
    ).toHaveAttribute('aria-valuetext', 'Context 20%');
    const agentMetrics = within(panel).getByRole('heading', {
      name: 'Subagents',
      level: 3,
    }).parentElement;
    if (!agentMetrics) {
      throw new Error('Expected the subagent metrics section');
    }
    expect(within(agentMetrics).getByText('Reviewer')).toBeVisible();

    fireEvent.mouseDown(within(panel).getByRole('tab', { name: 'Conversation' }), { button: 0 });
    expect(await within(panel).findByText('I checked the project.')).toBeVisible();
    expect(within(panel).getByText('former@example.test')).toBeVisible();
    fireEvent.mouseDown(within(panel).getByRole('tab', { name: 'Execution log' }), {
      button: 0,
    });
    const call = await within(panel).findByText('MCP · read_project');
    const summary = call.closest('summary');
    const disclosure = summary?.closest('details');
    if (!summary || !disclosure) {
      throw new Error('Expected an expandable tool call');
    }
    expect(disclosure.open).toBe(false);
    expect(transport.toolPreview).not.toHaveBeenCalled();
    fireEvent.click(summary);
    expect(disclosure.open).toBe(true);
    expect(within(disclosure).getByText('250 ms')).toBeVisible();
    expect(await within(disclosure).findByText('Fixture output preview')).toBeVisible();
    expect(transport.toolPreview).toHaveBeenCalledExactlyOnceWith({
      ref: awaiting.ref,
      toolId: 'step-1-tool-0',
    });
    fireEvent.click(summary);
    expect(disclosure.open).toBe(false);
    expect(transport.open).not.toHaveBeenCalled();

    fireEvent.click(within(panel).getByRole('button', { name: 'Open workspace' }));
    await waitFor(() => expect(transport.open).toHaveBeenCalledExactlyOnceWith(awaiting.ref));
    expect(await within(panel).findByText('Open request sent.')).toBeVisible();
  });

  it('opens another client’s details without launching it and tells the user when its record is gone', async () => {
    transport.detail.mockResolvedValueOnce(detail).mockResolvedValue(null);
    await renderActivity();
    fireEvent.click(await screen.findByRole('button', { name: /Finish CLI work/ }));
    const panel = screen.getByRole('region', { name: 'Session details' });
    expect(
      await within(panel).findByText('The client’s session record is no longer available.'),
    ).toBeVisible();
    expect(within(panel).getByRole('button', { name: 'Resume in a new terminal' })).toBeEnabled();
    expect(transport.detail).toHaveBeenLastCalledWith(running.ref);
    expect(transport.open).not.toHaveBeenCalled();
  });

  it('finds sessions by their last login and identifies the fallback in the detail header', async () => {
    const lastLogin = {
      ...running,
      account: 'recent@example.test',
      accountSource: 'last-login',
    } as const;
    transport.list.mockResolvedValue({ sessions: [awaiting, lastLogin] });
    transport.detail.mockImplementation(async (ref) => ({
      ...detail,
      session: ref.id === running.ref.id ? lastLogin : awaiting,
    }));
    await renderActivity();
    const sessions = await screen.findByRole('region', { name: 'Sessions' });
    const search = within(sessions).getByRole('textbox', { name: 'Search sessions' });

    fireEvent.change(search, { target: { value: 'recent@example.test' } });
    expect(within(sessions).queryByRole('button', { name: /Confirm a test command/ })).toBeNull();
    expect(within(sessions).getByRole('button', { name: /Finish CLI work/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const panel = screen.getByRole('region', { name: 'Session details' });
    expect(within(panel).getByText('recent@example.test')).toBeVisible();
    expect(within(panel).getByText('Last login')).toBeVisible();

    fireEvent.change(search, { target: { value: 'does not exist' } });
    fireEvent.click(within(sessions).getByRole('button', { name: 'Clear filters' }));
    expect(within(sessions).getByRole('button', { name: /Confirm a test command/ })).toBeVisible();
  });
});
