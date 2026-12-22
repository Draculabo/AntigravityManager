import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  readClientActivitySummary,
  readClientActivityDetail,
} from '@/modules/workspace/session-activity/session-details';
import { readClientActivityTimeline } from '@/modules/workspace/session-activity/session-execution-steps';
import { readClientToolPreview } from '@/modules/workspace/session-activity/tool-preview';

vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});

const sessionId = '53f35c8d-ade9-4b92-8a4e-cf7b997c672b';
const turnStartedAt = '2025-01-01T00:00:00Z';

function readClientActivityTurns(...args: Parameters<typeof readClientActivityDetail>) {
  return readClientActivityDetail(...args).turns;
}

function writeTranscript(root: string, answer = 'Assistant summary'): string {
  const logs = join(root, 'brain', sessionId, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  const transcript = join(logs, 'transcript.jsonl');
  const steps = [
    { type: 'USER_INPUT', step_index: 0, created_at: turnStartedAt, content: 'A question' },
    {
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      tool_calls: [
        { name: 'call_mcp_tool', args: { payload: 'tool-private-argument' } },
        { name: 'invoke_subagent', args: {} },
      ],
    },
    { type: 'GENERIC', step_index: 2, content: 'tool-private-output' },
    { type: 'GENERIC', step_index: 3, content: 'subagent result' },
    { type: 'PLANNER_RESPONSE', step_index: 4, content: answer },
  ];
  writeFileSync(transcript, steps.map((step) => JSON.stringify(step)).join('\n') + '\n{"partial":');
  return transcript;
}

describe('workspace session activity client data projection', () => {
  let scratch: string;
  let appData: string;

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'agm-session-activity-'));
    appData = join(scratch, 'client-data');
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it.each([
    ['<USER_REQUEST>確認してください</USER_REQUEST>', undefined, null],
    ['<USER_REQUEST>確認してください</USER_REQUEST>', 'Gemini 3.8 Flash', '3.8 Flash'],
    [
      '<USER_REQUEST>A question</USER_REQUEST><ADDITIONAL_METADATA>The user changed setting `Model Selection` from Neon to Gemini 3.8 Flash.</ADDITIONAL_METADATA>',
      undefined,
      '3.8 Flash',
    ],
    [
      '<USER_REQUEST>A question</USER_REQUEST><ADDITIONAL_METADATA>The user changed setting `Model Selection` from Hydrogen to 未知模型.</ADDITIONAL_METADATA>',
      undefined,
      '未知模型',
    ],
    [
      '<USER_REQUEST>The user changed setting `Model Selection` from Neon to Hydrogen.</USER_REQUEST>',
      undefined,
      null,
    ],
  ])('reads model metadata independently of the prompt for %s', (content, model, label) => {
    const transcript = writeTranscript(appData);
    writeFileSync(
      transcript,
      JSON.stringify({
        type: 'USER_INPUT',
        step_index: 0,
        created_at: turnStartedAt,
        content,
        model,
      }),
    );

    expect(readClientActivitySummary(appData, sessionId, true).agentMetrics?.model).toBe(label);
  });

  it('only displays text that the transcript recorded as a user prompt', () => {
    const transcript = writeTranscript(appData);
    const prompts = [
      ' ',
      '<USER_REQUEST> </USER_REQUEST><ADDITIONAL_METADATA>Client metadata</ADDITIONAL_METADATA>',
      '会話を確認してください',
      '세션을 확인해 주세요',
      'Error: the stream was interrupted. Can you explain this?',
    ];
    writeFileSync(
      transcript,
      prompts
        .map((content, step_index) => JSON.stringify({ type: 'USER_INPUT', step_index, content }))
        .join('\n'),
    );

    expect(readClientActivityTurns(appData, sessionId).map(({ prompt }) => prompt)).toEqual([
      null,
      null,
      ...prompts.slice(2),
    ]);
  });

  it('reads the recent timed steps and current command even without a task checklist', () => {
    const transcript = writeTranscript(appData);
    const steps = [
      { type: 'USER_INPUT', step_index: 0, created_at: turnStartedAt, content: 'Run checks' },
      {
        type: 'PLANNER_RESPONSE',
        step_index: 1,
        tool_calls: [
          { name: 'read_file', args: { Path: '/repo/src/main.ts' } },
          { name: 'run_command', args: { CommandLine: 'npm test' } },
        ],
      },
      {
        type: 'GENERIC',
        step_index: 2,
        content: 'Created At: 2025-01-01T00:00:01Z\nCompleted At: 2025-01-01T00:00:01.400Z',
      },
      { type: 'GENERIC', step_index: 3, content: 'Created At: 2025-01-01T00:00:02Z' },
    ];
    writeFileSync(transcript, steps.map((step) => JSON.stringify(step)).join('\n'));

    expect(readClientActivityDetail(appData, sessionId).overview?.progress).toMatchObject({
      phase: 'tool',
      phaseDetail: 'npm test',
      turnInFlight: true,
      toolCount: 2,
      tasks: [],
      recentActivity: [
        { label: 'main.ts', status: 'complete', durationMs: 400 },
        { label: 'npm test', status: 'running', durationMs: null },
      ],
    });
    const startedAt = Date.parse(turnStartedAt);
    expect(
      readClientActivityDetail(appData, sessionId, undefined, startedAt + 5_000).overview?.progress,
    ).toMatchObject({ elapsedMs: 5_000, turnInFlight: false });
    expect(
      readClientActivityDetail(appData, sessionId, undefined, startedAt - 1).overview?.progress,
    ).toMatchObject({ turnInFlight: true });
  });

  it('reports a partial tool step until its final bytes arrive and ignores its replay', () => {
    const file = writeTranscript(appData);
    const step = JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 5,
      tool_calls: [{ name: 'read_file', args: {} }],
    });
    const cache = new Map();
    const read = () => readClientActivityDetail(appData, sessionId, undefined, undefined, cache);
    appendFileSync(file, '\n' + step.slice(0, -1));
    expect(read().incomplete).toBe(true);
    expect(readClientActivityTimeline(appData, sessionId)?.incomplete).toBe(true);
    appendFileSync(file, '}\n' + step + '\n');
    expect(read().incomplete).toBeFalsy();
    expect(read().turns[0].tools?.filter(({ label }) => label === 'read_file')).toHaveLength(1);
    const timeline = readClientActivityTimeline(appData, sessionId);
    expect(timeline?.incomplete).toBe(false);
    expect(
      timeline?.steps.filter((entry) => entry.kind === 'tool' && entry.tool.label === 'read_file'),
    ).toHaveLength(1);
  });

  it('reads usage from the original database and shows full transcript text and tool classes', () => {
    const transcript = writeTranscript(appData);
    const fullAnswer = 'Assistant answer. '.repeat(65) + 'End of the response.';
    writeFileSync(
      transcript.replace('transcript.jsonl', 'transcript_full.jsonl'),
      JSON.stringify({ type: 'PLANNER_RESPONSE', step_index: 4, content: fullAnswer }),
    );
    mkdirSync(join(appData, 'conversations'));
    const databasePath = join(appData, 'conversations', `${sessionId}.db`);
    copyFileSync('src/tests/fixtures/workspace-session-activity.db', databasePath);
    writeFileSync(join(appData, 'brain', sessionId, 'task.md'), '- [x] Inspect\n- [/] Verify\n');
    const unusedLog = join(dirname(transcript), 'telemetry.jsonl');
    writeFileSync(unusedLog, '');
    truncateSync(unusedLog, 4 * 1024 * 1024 + 1);

    expect(readClientActivityDetail(appData, sessionId).overview).toMatchObject({
      progress: {
        tasks: [
          { title: 'Inspect', status: 'complete' },
          { title: 'Verify', status: 'running' },
        ],
      },
      contextInput: { cached: 1500, newInput: 500 },
      statistics: {
        requestCount: 1,
        totalTokens: 2100,
        inputTokens: 500,
        cacheReadTokens: 1500,
        outputTokens: 100,
        cacheHitPercent: 75,
      },
    });

    const before = readFileSync(databasePath);
    expect(readClientActivitySummary(appData, sessionId)).toEqual({
      context: {
        used: 2000,
        limit: 200000,
        breakdown: [{ key: 'group-0', kind: 'system-prompt', tokens: 2000 }],
      },
      currentAction: null,
      lastTool: 'invoke_subagent',
    });
    const generation = readClientActivityTimeline(appData, sessionId)?.steps.find(
      (step) => step.kind === 'generation',
    );
    expect(generation).toMatchObject({
      firstTokenMs: 2000,
      output: 100,
      timing: {
        durationMs: 7000,
        streamingMs: 5000,
        streamingTokensPerSecond: 20,
        requestTokensPerSecond: 14.3,
      },
    });
    expect(
      readClientActivityTurns(appData, sessionId, (start, end) => {
        expect(start).toBe(Date.parse(turnStartedAt));
        expect(end).toBe(Date.parse('2025-01-01T00:00:08Z'));
        return 'owner@example.test';
      }),
    ).toEqual([
      {
        number: 1,
        prompt: 'A question',
        response: fullAnswer,
        account: 'owner@example.test',
        input: 500,
        output: 100,
        cache: 1500,
        tokensPerSecond: 20,
        firstTokenMs: 2000,
        tools: [
          expect.objectContaining({ label: 'call_mcp_tool', kind: 'mcp' }),
          expect.objectContaining({ label: 'invoke_subagent', kind: 'subagent' }),
        ],
      },
    ]);
    expect(readFileSync(databasePath)).toEqual(before);
  });

  it('projects call timing and display descriptions without raw input or output', () => {
    const transcript = writeTranscript(appData);
    const steps = [
      { type: 'USER_INPUT', step_index: 0, content: 'Check the project' },
      {
        type: 'PLANNER_RESPONSE',
        step_index: 1,
        tool_calls: [
          { name: 'read_file', args: { Path: 'C:\\projects\\demo\\report.md' } },
          {
            name: 'run_command',
            args: {
              CommandLine: 'fixture-command-with-private-argument',
              toolSummary: 'Check status',
            },
          },
          { name: 'run_command', args: { CommandLine: 'fixture-command-without-summary' } },
        ],
      },
      {
        type: 'GENERIC',
        step_index: 2,
        content:
          'Created At: 2025-01-01T00:00:01Z\nCompleted At: 2025-01-01T00:00:02Z\nfixture-raw-output',
      },
      { type: 'GENERIC', step_index: 3, content: 'fixture-raw-command-output' },
    ];
    writeFileSync(transcript, steps.map((step) => JSON.stringify(step)).join('\n'));
    const calls = readClientActivityTurns(appData, sessionId)[0]?.tools;

    expect(calls).toEqual([
      {
        id: 'step-1-tool-0',
        label: 'read_file',
        kind: 'tool',
        description: 'report.md',
        startedAt: '2025-01-01T00:00:01.000Z',
        completedAt: '2025-01-01T00:00:02.000Z',
        durationMs: 1000,
        outputRecorded: true,
      },
      {
        id: 'step-1-tool-1',
        label: 'run_command',
        kind: 'tool',
        description: 'Check status',
        startedAt: null,
        completedAt: null,
        durationMs: null,
        outputRecorded: true,
      },
      {
        id: 'step-1-tool-2',
        label: 'run_command',
        kind: 'tool',
        description: null,
        startedAt: null,
        completedAt: null,
        durationMs: null,
        outputRecorded: false,
      },
    ]);
  });

  it('redacts credential text and leaves missing metrics unknown', () => {
    writeTranscript(appData, 'Authorization: Bearer synthetic-value');

    expect(readClientActivitySummary(appData, sessionId)).toEqual({
      context: null,
      currentAction: null,
      lastTool: 'invoke_subagent',
    });
    expect(readClientActivityTurns(appData, sessionId)).toMatchObject([
      {
        response: expect.stringContaining('[REDACTED]'),
        account: null,
        input: null,
        output: null,
        cache: null,
        tokensPerSecond: null,
        firstTokenMs: null,
      },
    ]);
    expect(readClientActivityTurns(appData, sessionId)[0]?.response).not.toContain(
      'synthetic-value',
    );
  });

  it('preserves ordinary output, masks credentials, and withholds credential files', () => {
    const transcript = writeTranscript(appData);
    const steps = [
      { type: 'USER_INPUT', step_index: 0, content: 'Check the project' },
      {
        type: 'PLANNER_RESPONSE',
        step_index: 1,
        tool_calls: [
          { name: 'run_command', args: { CommandLine: 'fixture-private-argument' } },
          { name: 'read_file', args: { Path: '/project/.env.local' } },
          { name: 'read_file', args: { Path: '/project/.env.example' } },
        ],
      },
      {
        type: 'GENERIC',
        step_index: 2,
        content:
          'Command: fixture-private-argument\nOutput:\nTests passed\nOwner: dev@example.test\nReport: C:\\Users\\developer\\report.md\nMY_API_KEY=fixture-private-token',
      },
      { type: 'GENERIC', step_index: 3, content: 'fixture-private-file' },
      { type: 'GENERIC', step_index: 4, content: 'PORT=3000' },
    ];
    writeFileSync(transcript, steps.map((step) => JSON.stringify(step)).join('\n'));

    expect(readClientToolPreview(appData, sessionId, 'step-1-tool-0')).toEqual({
      state: 'available',
      text: 'Tests passed\nOwner: dev@example.test\nReport: C:\\Users\\developer\\report.md\nMY_API_KEY= [REDACTED]',
    });
    expect(readClientToolPreview(appData, sessionId, 'step-1-tool-1')).toEqual({
      state: 'sensitive',
    });
    expect(readClientToolPreview(appData, sessionId, 'step-1-tool-2')).toEqual({
      state: 'available',
      text: 'PORT=3000',
    });
    expect(readClientToolPreview(appData, sessionId, 'step-1-tool-3')).toEqual({
      state: 'unavailable',
    });
  });

  it('rejects escaping symlinks, invalid IDs, and oversized transcripts', () => {
    const external = join(scratch, 'external');
    const source = writeTranscript(external);
    mkdirSync(appData);
    symlinkSync(
      join(external, 'brain'),
      join(appData, 'brain'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    expect(readClientActivityTurns(appData, sessionId)).toEqual([]);
    expect(readClientActivityTurns(external, '../../external')).toEqual([]);
    truncateSync(source, 17 * 1024 * 1024);
    expect(readClientActivityTurns(external, sessionId)).toEqual([]);
  });

  it('keeps user and AGY messages when optional database metadata cannot be read', () => {
    writeTranscript(appData, 'AGY reply from the client log.');
    mkdirSync(join(appData, 'conversations'));
    const database = join(appData, 'conversations', `${sessionId}.db`);
    writeFileSync(database, '');
    truncateSync(database, 65 * 1024 * 1024);

    expect(readClientActivityTurns(appData, sessionId)).toMatchObject([
      {
        number: 1,
        prompt: 'A question',
        response: 'AGY reply from the client log.',
        input: null,
        tools: null,
      },
    ]);
  });

  it('joins only AGY text to its own user message when only the full transcript is present', () => {
    const transcript = writeTranscript(appData);
    rmSync(transcript);
    const steps = [
      { type: 'USER_INPUT', step_index: 0, content: '<USER_REQUEST>First request</USER_REQUEST>' },
      { type: 'PLANNER_RESPONSE', step_index: 1, content: 'First AGY update' },
      { type: 'GENERIC', step_index: 2, content: 'Tool output' },
      { type: 'PLANNER_RESPONSE', step_index: 3, content: 'First AGY reply' },
      { type: 'USER_INPUT', step_index: 4, content: 'Next request' },
      { type: 'PLANNER_RESPONSE', step_index: 5, tool_calls: [{ name: 'read_file' }] },
    ];
    writeFileSync(
      transcript.replace('transcript.jsonl', 'transcript_full.jsonl'),
      steps.map((step) => JSON.stringify(step)).join('\n'),
    );

    expect(readClientActivityTurns(appData, sessionId)).toMatchObject([
      { number: 1, prompt: 'First request', response: 'First AGY update\n\nFirst AGY reply' },
      { number: 2, prompt: 'Next request', response: null },
    ]);
  });

  it('retains separate user messages when the desktop client reuses a step index', () => {
    const transcript = writeTranscript(appData);
    const steps = [
      { type: 'USER_INPUT', step_index: 5, content: 'First message' },
      { type: 'USER_INPUT', step_index: 5, content: 'Follow-up message' },
      { type: 'PLANNER_RESPONSE', step_index: 6, content: 'AGY answers the follow-up.' },
    ];
    const contents = steps.map((step) => JSON.stringify(step)).join('\n');
    writeFileSync(transcript, contents);
    writeFileSync(transcript.replace('transcript.jsonl', 'transcript_full.jsonl'), contents);
    expect(readClientActivityTurns(appData, sessionId)).toMatchObject([
      { number: 1, prompt: 'First message', response: null },
      { number: 2, prompt: 'Follow-up message', response: 'AGY answers the follow-up.' },
    ]);
  });
});
