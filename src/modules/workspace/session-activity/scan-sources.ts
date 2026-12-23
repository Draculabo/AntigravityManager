import { isEqual } from 'lodash-es';
import type { ActivityRootChange } from './activity-watcher';
import type { SessionActivityLiveObservation } from './live-observations';
import {
  findLocalActivitySession,
  listLocalActivitySessions,
  type ActivityRoot,
  type LocalActivitySession,
} from './local-sessions';
import { readActivityIndex, type IndexedSession } from './session-index';
import {
  collectSessionCandidates,
  rankSessionCandidates,
  sessionRetentionMs,
} from './session-rows';

interface RootSnapshot {
  local: Map<string, LocalActivitySession>;
  indexed: IndexedSession[];
}

function observationKey(row: SessionActivityLiveObservation) {
  return `${row.storage}:${row.conversationId}`;
}

export function changedLiveSessions(
  previous: readonly SessionActivityLiveObservation[],
  next: readonly SessionActivityLiveObservation[],
) {
  const changes = new Map<ActivityRoot['storage'], Set<string>>();
  const before = new Map(previous.map((row) => [observationKey(row), row]));
  const after = new Map(next.map((row) => [observationKey(row), row]));
  for (const [id, row] of new Map([...before, ...after])) {
    if (!row.storage || isEqual(before.get(id), after.get(id))) {
      continue;
    }
    const storage = row.storage === 'app' ? 'desktop' : row.storage;
    const ids = changes.get(storage) ?? new Set<string>();
    ids.add(row.conversationId);
    changes.set(storage, ids);
  }
  return changes;
}

export class ScanSources {
  private readonly snapshots = new Map<ActivityRoot, RootSnapshot>();

  async refresh(
    change: ActivityRootChange,
    now: number,
    observations: readonly SessionActivityLiveObservation[],
  ) {
    const { root, sessionIds, indexChanged } = change;
    const snapshot = this.snapshots.get(root) ?? {
      local: new Map<string, LocalActivitySession>(),
      indexed: [],
    };
    if (sessionIds === null) {
      const records = await listLocalActivitySessions([root]);
      snapshot.local = new Map(records.map((record) => [record.id.toLowerCase(), record]));
    } else {
      for (const id of sessionIds) {
        const record = await findLocalActivitySession(root, id);
        if (record) {
          snapshot.local.set(id.toLowerCase(), record);
        } else {
          snapshot.local.delete(id.toLowerCase());
        }
      }
    }
    if (indexChanged) {
      snapshot.indexed = await readActivityIndex(root, now - sessionRetentionMs);
    }
    this.snapshots.set(root, snapshot);

    const related = [...this.snapshots.entries()]
      .filter(([other]) => other.storage === root.storage)
      .map(([, value]) => value);
    const ids =
      sessionIds && !indexChanged ? new Set([...sessionIds].map((id) => id.toLowerCase())) : null;
    const local = related.flatMap((part) =>
      ids ? [...ids].flatMap((id) => part.local.get(id) ?? []) : [...part.local.values()],
    );
    const indexed = related.flatMap((part) =>
      ids
        ? part.indexed.filter((row) => ids.has(row.id) || (row.parent && ids.has(row.parent)))
        : part.indexed,
    );
    const live = observations.filter(
      (item) =>
        (!ids || ids.has(item.conversationId.toLowerCase())) &&
        (item.storage === 'app' ? 'desktop' : item.storage) === root.storage,
    );
    const candidates = collectSessionCandidates(local, indexed, live, now);
    return rankSessionCandidates(
      candidates.filter(({ ref }) => !ids || ids.has(ref.id.toLowerCase())),
      now,
    );
  }
}
