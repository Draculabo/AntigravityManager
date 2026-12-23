import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import recorderSource from 'virtual:session-activity-recorder';
import { liveSnapshotSchema } from '@/modules/workspace/session-activity/recorder/snapshot';
import { readSessionActivityLiveObservations } from '@/modules/workspace/session-activity/live-observations';
import { runSessionActivityRecorder } from '../support/session-activity-recorder-harness';

const conversationId = '83e5db15-1b77-467c-baec-8c99b0b98471';
let spool: string;
let script: string;

beforeEach(async () => {
  spool = await mkdtemp(join(tmpdir(), 'agm-live-recorder-'));
  script = join(spool, 'recorder.mjs');
  await writeFile(script, recorderSource);
});

afterEach(async () => {
  await rm(spool, { recursive: true, force: true });
});

function invoke(event: string, input: string) {
  return runSessionActivityRecorder(script, event, spool, input);
}

async function observation(channel: 'status' | 'hook') {
  const text = await readFile(
    join(spool, 'cli.' + conversationId + '.' + channel + '.json'),
    'utf8',
  );
  return liveSnapshotSchema.parse(JSON.parse(text));
}

it('reads both channels of a session even when newer files fill the spool', async () => {
  const now = Date.now();
  const snapshot = {
    storage: 'cli',
    channel: 'status',
    updatedAt: now,
    stateObservedAt: now,
    state: 'running',
    workspacePath: null,
    action: 'model',
    accountObservations: [],
    subagents: null,
  };
  const ids = Array.from(
    { length: 1025 },
    (_, i) => '00000000-0000-0000-0000-' + String(i).padStart(12, '0'),
  );
  for (let index = 0; index < ids.length; index += 32) {
    await Promise.all(
      ids
        .slice(index, index + 32)
        .map((id) =>
          writeFile(
            join(spool, 'cli.' + id + '.status.json'),
            JSON.stringify({ ...snapshot, conversationId: id }),
          ),
        ),
    );
  }
  await writeFile(
    join(spool, 'cli.' + ids[0] + '.hook.json'),
    JSON.stringify({
      ...snapshot,
      channel: 'hook',
      conversationId: ids[0],
      updatedAt: now + 1,
      stateObservedAt: now + 1,
      state: 'completed',
    }),
  );
  const observed = await readSessionActivityLiveObservations(spool, now + 1);
  expect(observed.map((entry) => entry.conversationId).sort()).toEqual(ids);
  expect(observed.find((entry) => entry.conversationId === ids[0])?.state).toBe('completed');
}, 30000);

it('publishes all child activity and replaces the prior state for a large valid status', async () => {
  const status = { session_id: conversationId, agent_state: 'working' };
  await invoke('statusLine', JSON.stringify(status));
  const previous = await observation('status');
  const history = Array.from({ length: 65 }, (_, i) => ({
    accountEmail: 'user' + i + '@example.com',
    observedAt: previous.updatedAt - 65 + i,
  }));
  await writeFile(
    join(spool, 'cli.' + conversationId + '.status.json'),
    JSON.stringify({ ...previous, accountObservations: history }),
  );
  const subagents = Array.from({ length: 100 }, (_, i) => ({
    name: '任务'.repeat(44) + i,
    role: '审核'.repeat(44),
    status: 'running',
  }));
  await invoke(
    'statusLine',
    JSON.stringify({ ...status, tool_confirmation_pending: true, subagents }),
  );
  const [observed] = await readSessionActivityLiveObservations(spool);
  expect(observed.state).toBe('waiting');
  expect(observed.subagents).toEqual(subagents);
  expect(observed.accountObservations).toEqual(history);
});

it('acknowledges hooks without writing invalid IDs or oversized input', async () => {
  expect(await invoke('PreToolUse', '{')).toBe('{"decision":"allow"}\n');
  expect(await invoke('Stop', JSON.stringify({ conversationId: '../not-a-session' }))).toBe(
    '{"decision":"stop"}\n',
  );
  expect(
    await invoke(
      'statusLine',
      JSON.stringify({ conversation_id: conversationId, ignored: 'x'.repeat(2 * 1024 * 1024) }),
    ),
  ).toBe('');
  expect(await readdir(spool)).toEqual(['recorder.mjs']);
});

it('keeps completion time and account history across standalone status invocations', async () => {
  const status = { session_id: conversationId, cwd: spool };
  expect(await invoke('statusLine', JSON.stringify({ ...status, agent_state: 'idle' }))).toBe('');
  expect(await observation('status')).toMatchObject({ state: null, stateObservedAt: null });

  await invoke(
    'statusLine',
    JSON.stringify({ ...status, agent_state: 'working', email: 'a@example.com' }),
  );
  const working = await observation('status');
  expect(working).toMatchObject({
    state: 'running',
    action: 'model',
    workspacePath: spool,
    accountObservations: [{ accountEmail: 'a@example.com', observedAt: working.updatedAt }],
  });
  await invoke(
    'statusLine',
    JSON.stringify({ ...status, agent_state: 'idle', email: 'b@example.com' }),
  );
  const completed = await observation('status');
  expect(completed).toMatchObject({
    state: 'completed',
    stateObservedAt: completed.updatedAt,
    accountObservations: [
      { accountEmail: 'a@example.com', observedAt: working.updatedAt },
      { accountEmail: 'b@example.com', observedAt: completed.updatedAt },
    ],
  });
  await invoke('statusLine', JSON.stringify({ session_id: conversationId, agent_state: 'idle' }));
  expect(await observation('status')).toMatchObject({
    state: 'completed',
    stateObservedAt: completed.updatedAt,
    workspacePath: spool,
    accountObservations: completed.accountObservations,
  });
});
