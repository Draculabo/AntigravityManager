// @vitest-environment node
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchActivityRoots } from '@/modules/workspace/session-activity/activity-watcher';
import type { ActivityRoot } from '@/modules/workspace/session-activity/local-sessions';

const watch = vi.hoisted(() => vi.fn());
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  watch,
}));

const cli: ActivityRoot = { storage: 'cli', dataDir: '/cli', workspacePath: null };
const ide: ActivityRoot = { storage: 'ide', dataDir: '/ide', workspacePath: null };
const first = '66e65e53-654b-41c5-9f93-a1d874c27744';
const second = '179600dc-21c2-4339-9ea7-ceb61a54ca22';

function observe(unwatchable?: ActivityRoot) {
  const events = new Map<string, EventEmitter>();
  watch.mockImplementation((dir: string, _options: object, listener: () => void) => {
    if (dir === unwatchable?.dataDir) {
      throw Object.assign(new Error('Recursive watch unavailable'), { code: 'ENOSPC' });
    }
    const source = new EventEmitter();
    events.set(dir, source);
    source.on('change', listener);
    return Object.assign(source, { close: () => source.removeAllListeners() });
  });
  const listener = vi.fn();
  const watcher = watchActivityRoots([cli, ide], listener);
  return {
    watcher,
    listener,
    emit(root: ActivityRoot, filename: string | null, event = 'change') {
      expect(events.get(root.dataDir)?.emit('change', event, filename)).toBe(true);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  watch.mockReset();
});

describe('session activity file notifications', () => {
  it('ignores shared memory and unrelated files but preserves summary and WAL changes', () => {
    const { emit, listener, watcher } = observe();
    try {
      emit(cli, 'conversation_summaries.db-shm');
      emit(cli, `conversations\\${first}.db-shm`, 'rename');
      emit(cli, 'settings.json');
      emit(cli, `brain/${first}/scratch.txt`);
      emit(cli, 'brain/invalid/.system_generated/logs/transcript.jsonl');
      vi.advanceTimersByTime(200);
      expect(listener).not.toHaveBeenCalled();
      emit(ide, 'conversation_summaries.db-wal');
      emit(cli, 'conversation_summaries.db');
      vi.advanceTimersByTime(200);
      expect(listener.mock.calls).toEqual([
        [
          [ide, cli].map((root) => ({
            root,
            indexChanged: true,
            sessionIds: new Set(),
            annotationIds: new Set(),
          })),
        ],
      ]);
    } finally {
      watcher.close();
    }
  });

  it('groups dirty sessions by root without expanding a parent notification to a full scan', () => {
    const { emit, listener, watcher } = observe();
    try {
      emit(cli, 'brain', 'rename');
      emit(cli, `brain\\${first}\\.system_generated\\logs\\transcript.jsonl`);
      emit(cli, `brain/${first}/.system_generated/logs/transcript_full.jsonl`);
      emit(cli, `conversations/${second}.db-wal`);
      emit(cli, `annotations/${first}.pbtxt`);
      emit(ide, `brain/${second}`, 'rename');
      emit(ide, 'conversation_summaries.db-wal');
      vi.advanceTimersByTime(200);
      expect(listener.mock.calls).toEqual([
        [
          [
            {
              root: cli,
              indexChanged: false,
              sessionIds: new Set([first, second]),
              annotationIds: new Set([first]),
            },
            {
              root: ide,
              indexChanged: true,
              sessionIds: new Set([second]),
              annotationIds: new Set(),
            },
          ],
        ],
      ]);
    } finally {
      watcher.close();
    }
  });

  it('limits missing filenames to the affected root and cancels pending work on close', () => {
    const { emit, listener, watcher } = observe();
    try {
      emit(ide, null);
      vi.advanceTimersByTime(200);
      emit(cli, `conversations/${first}.db`);
      watcher.close();
      vi.advanceTimersByTime(2000);
      expect(listener.mock.calls).toEqual([
        [[{ root: ide, indexChanged: true, sessionIds: null, annotationIds: new Set() }]],
      ]);
    } finally {
      watcher.close();
    }
  });

  it('rescans only the unavailable watcher until closed', () => {
    const { listener, watcher } = observe(cli);
    try {
      vi.advanceTimersByTime(1200);
      watcher.close();
      vi.advanceTimersByTime(2000);
      expect(listener.mock.calls).toEqual([
        [[{ root: cli, indexChanged: true, sessionIds: null, annotationIds: new Set() }]],
      ]);
    } finally {
      watcher.close();
    }
  });
});
