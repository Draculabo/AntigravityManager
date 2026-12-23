import { watch, type FSWatcher, type WatchEventType } from 'node:fs';
import { SessionActivityRefSchema } from './contracts';
import type { ActivityRoot } from './local-sessions';

export interface ActivityRootChange {
  root: ActivityRoot;
  sessionIds: ReadonlySet<string> | null;
  annotationIds: ReadonlySet<string>;
  indexChanged: boolean;
}

export interface ActivityFileWatcher {
  start(roots: readonly ActivityRoot[]): void;
  close: () => void;
}

type ActivityDirectory = 'brain' | 'conversations' | 'annotations';
type ActivityChange = 'root' | 'index' | { directory: ActivityDirectory; id: string | null };

function sessionIdFromPath(directory: ActivityDirectory, parts: string[], event: WatchEventType) {
  const [, name, file, logs, transcript] = parts;
  if (!name) {
    return null;
  }
  switch (directory) {
    case 'conversations':
      if (parts.length === 2 && name.endsWith('.db-wal')) {
        return name.slice(0, -'.db-wal'.length);
      }
      return parts.length === 2 && name.endsWith('.db') ? name.slice(0, -'.db'.length) : null;
    case 'annotations':
      return parts.length === 2 && name.endsWith('.pbtxt') ? name.slice(0, -'.pbtxt'.length) : null;
    case 'brain':
      if (parts.length === 2) {
        return event === 'rename' ? name : null;
      }
      if (parts.length === 3 && file === 'task.md') {
        return name;
      }
      if (file !== '.system_generated') {
        return null;
      }
      if (parts.length === 3 || (parts.length === 4 && logs === 'logs')) {
        return event === 'rename' ? name : null;
      }
      return parts.length === 5 &&
        logs === 'logs' &&
        (transcript === 'transcript.jsonl' || transcript === 'transcript_full.jsonl')
        ? name
        : null;
  }
}

function classifyActivityChange(
  event: WatchEventType,
  filename: string | null,
): ActivityChange | null {
  if (!filename) {
    return 'root';
  }
  if (filename === 'conversation_summaries.db' || filename === 'conversation_summaries.db-wal') {
    return 'index';
  }
  const parts = filename.replaceAll('\\', '/').split('/');
  const directory = parts[0];
  if (directory !== 'brain' && directory !== 'conversations' && directory !== 'annotations') {
    return null;
  }
  if (parts.length === 1) {
    return event === 'rename' ? { directory, id: null } : null;
  }
  const id = sessionIdFromPath(directory, parts, event);
  return id && SessionActivityRefSchema.shape.id.safeParse(id).success ? { directory, id } : null;
}

class PendingChange {
  private readonly directories = new Map<ActivityDirectory, 'parent' | 'child'>();
  private readonly sessionIds = new Set<string>();
  private readonly annotationIds = new Set<string>();
  private indexChanged = false;
  private rescan = false;

  add(change: ActivityChange) {
    if (change === 'index' || change === 'root') {
      this.indexChanged = true;
      this.rescan ||= change === 'root';
      return;
    }
    const { directory, id } = change;
    if (id === null) {
      // A child event only explains a parent rename in the same directory.
      if (!this.directories.has(directory)) {
        this.directories.set(directory, 'parent');
      }
      return;
    }
    this.directories.set(directory, 'child');
    this.sessionIds.add(id);
    if (directory === 'annotations') {
      this.annotationIds.add(id);
    }
  }

  result(root: ActivityRoot): ActivityRootChange {
    const rescan = this.rescan || [...this.directories.values()].includes('parent');
    return {
      root,
      sessionIds: rescan ? null : this.sessionIds,
      annotationIds: this.annotationIds,
      indexChanged: this.indexChanged,
    };
  }
}

class SessionActivityWatcher implements ActivityFileWatcher {
  private readonly pending = new Map<ActivityRoot, PendingChange>();
  private readonly watchers = new Set<FSWatcher>();
  private readonly retries = new Map<ActivityRoot, ReturnType<typeof setTimeout>>();
  private closed = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly listener: (changes: readonly ActivityRootChange[]) => void) {}

  start(roots: readonly ActivityRoot[]) {
    for (const root of roots) {
      this.attach(root);
    }
  }

  private flush() {
    this.debounceTimer = null;
    const changes: ActivityRootChange[] = [];
    for (const [root, pending] of this.pending) {
      changes.push(pending.result(root));
    }
    this.pending.clear();
    this.listener(changes);
  }

  private notify(root: ActivityRoot, change: ActivityChange | null) {
    if (this.closed || !change) {
      return;
    }
    let entry = this.pending.get(root);
    if (!entry) {
      entry = new PendingChange();
      this.pending.set(root, entry);
    }
    entry.add(change);
    this.debounceTimer ??= setTimeout(this.flush.bind(this), 80);
  }

  private retry(root: ActivityRoot) {
    if (this.closed || this.retries.has(root)) {
      return;
    }
    this.retries.set(root, setTimeout(this.attach.bind(this, root), 1000));
  }

  private attach(root: ActivityRoot) {
    const recovering = this.retries.delete(root);
    try {
      const watcher = watch(root.dataDir, { recursive: true }, (event, filename) => {
        this.notify(root, classifyActivityChange(event, filename));
      });
      watcher.once('error', () => {
        this.watchers.delete(watcher);
        watcher.close();
        this.retry(root);
      });
      this.watchers.add(watcher);
    } catch (error) {
      this.retry(root);
      if (isUnavailable(error)) {
        return;
      }
    }
    if (recovering) {
      this.notify(root, 'root');
    }
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.pending.clear();
    for (const timer of this.retries.values()) {
      clearTimeout(timer);
    }
    this.retries.clear();
    for (const watcher of this.watchers) {
      watcher.close();
    }
    this.watchers.clear();
  }
}

export function watchActivityRoots(
  roots: readonly ActivityRoot[],
  listener: (changes: readonly ActivityRootChange[]) => void,
): ActivityFileWatcher {
  const watcher = new SessionActivityWatcher(listener);
  watcher.start(roots);
  return watcher;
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
