import { watch, type FSWatcher } from 'node:fs';
import { SessionActivityRefSchema } from './contracts';
import type { ActivityRoot } from './local-sessions';

export interface ActivityRootChange {
  root: ActivityRoot;
  sessionIds: ReadonlySet<string> | null;
  annotationIds: ReadonlySet<string>;
  indexChanged: boolean;
}

export interface ActivityFileWatcher {
  close: () => void;
}

type ActivityChange = 'root' | 'directory' | 'index' | { id: string; annotation: boolean };

function classifyActivityChange(event: string, filename: string | null): ActivityChange | null {
  if (!filename) {
    return 'root';
  }
  const path = filename.replaceAll('\\', '/');
  if (path === 'conversation_summaries.db' || path === 'conversation_summaries.db-wal') {
    return 'index';
  }
  if (path === 'brain' || path === 'conversations' || path === 'annotations') {
    return event === 'rename' ? 'directory' : null;
  }
  const id =
    /^conversations\/([^/]+)\.db(?:-wal)?$/.exec(path)?.[1] ??
    /^annotations\/([^/]+)\.pbtxt$/.exec(path)?.[1] ??
    /^brain\/([^/]+)\/(?:task\.md|\.system_generated\/logs\/transcript(?:_full)?\.jsonl)$/.exec(
      path,
    )?.[1] ??
    (event === 'rename'
      ? /^brain\/([^/]+)(?:\/\.system_generated(?:\/logs)?)?$/.exec(path)?.[1]
      : undefined);
  if (!id || !SessionActivityRefSchema.shape.id.safeParse(id).success) {
    return null;
  }
  return { id, annotation: path.startsWith('annotations/') };
}

interface PendingChange {
  sessionIds: Set<string> | null;
  annotationIds: Set<string>;
  indexChanged: boolean;
  directoryChanged: boolean;
}

export function watchActivityRoots(
  roots: readonly ActivityRoot[],
  listener: (changes: readonly ActivityRootChange[]) => void,
): ActivityFileWatcher {
  const pending = new Map<ActivityRoot, PendingChange>();
  const watchers = new Set<FSWatcher>();
  const retries = new Set<ReturnType<typeof setTimeout>>();
  let closed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  function flush() {
    debounceTimer = null;
    const changes: ActivityRootChange[] = [];
    for (const [root, { sessionIds, annotationIds, indexChanged, directoryChanged }] of pending) {
      // Some platforms report a parent rename alongside the more precise child events.
      changes.push({
        root,
        sessionIds: directoryChanged && !sessionIds?.size ? null : sessionIds,
        annotationIds,
        indexChanged,
      });
    }
    pending.clear();
    listener(changes);
  }

  function notify(root: ActivityRoot, change: ActivityChange | null) {
    if (closed || !change) {
      return;
    }
    let entry = pending.get(root);
    if (!entry) {
      entry = {
        sessionIds: new Set(),
        annotationIds: new Set(),
        indexChanged: false,
        directoryChanged: false,
      };
      pending.set(root, entry);
    }
    if (change === 'root') {
      entry.sessionIds = null;
      entry.indexChanged = true;
    } else if (change === 'directory') {
      entry.directoryChanged = true;
    } else if (change === 'index') {
      entry.indexChanged = true;
    } else {
      entry.sessionIds?.add(change.id);
      if (change.annotation) {
        entry.annotationIds.add(change.id);
      }
    }
    debounceTimer ??= setTimeout(flush, 80);
  }

  function retry(root: ActivityRoot) {
    if (closed) {
      return;
    }
    const timer = setTimeout(() => {
      retries.delete(timer);
      attach(root);
      notify(root, 'root');
    }, 1000);
    retries.add(timer);
  }

  function attach(root: ActivityRoot) {
    try {
      const watcher = watch(root.dataDir, { recursive: true }, (event, filename) => {
        notify(root, classifyActivityChange(event, filename));
      });
      watcher.once('error', () => {
        watchers.delete(watcher);
        watcher.close();
        retry(root);
      });
      watchers.add(watcher);
    } catch (error) {
      if (!isUnavailable(error)) {
        retry(root);
      }
    }
  }

  for (const root of roots) {
    attach(root);
  }

  return {
    close() {
      if (closed) {
        return;
      }
      closed = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      pending.clear();
      for (const timer of retries) {
        clearTimeout(timer);
      }
      for (const watcher of watchers) {
        watcher.close();
      }
    },
  };
}

function isUnavailable(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' ||
      error.code === 'ENOTDIR' ||
      error.code === 'EACCES' ||
      error.code === 'EPERM')
  );
}
