import { lstatSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { desc, eq, gte, or } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import { redactDiagnosticText } from '@/shared/observability/sentryPrivacy';
import { SessionActivityRefSchema } from './contracts';
import type { ActivityRoot } from './local-sessions';

const summaries = sqliteTable('conversation_summaries', {
  id: text('conversation_id'),
  title: text('title'),
  workspaceUris: text('workspace_uris'),
  modified: text('last_modified_time'),
  parent: text('parent_conversation_id'),
  agent: text('agent_name'),
  status: text('status'),
  notFullyIdle: integer('not_fully_idle'),
  killed: integer('killed'),
});
const selectSummary = {
  id: summaries.id,
  title: summaries.title,
  workspaceUris: summaries.workspaceUris,
  modified: summaries.modified,
  parent: summaries.parent,
  agent: summaries.agent,
  status: summaries.status,
  notFullyIdle: summaries.notFullyIdle,
  killed: summaries.killed,
};
const row = z.object({
  id: SessionActivityRefSchema.shape.id,
  title: z.string().nullable(),
  workspaceUris: z.string().max(16_384).nullable(),
  modified: z.string(),
  parent: z.string().nullable(),
  agent: z.string().nullable(),
  status: z.string().nullable(),
  notFullyIdle: z.number().nullable(),
  killed: z.number().nullable(),
});
const uriArray = z.array(z.string()).max(64);
const busy = new Set(['CASCADE_RUN_STATUS_RUNNING', 'CASCADE_RUN_STATUS_BUSY']);

function workspacePath(payload: string | null): string | null {
  if (!payload) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(payload);
    const parsed = uriArray.safeParse(value);
    if (parsed.success) {
      const uri = parsed.data.find((value) => value.startsWith('file:'));
      if (uri) {
        const url = new URL(uri);
        if (!url.host || url.host === 'localhost') {
          return fileURLToPath(url);
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

function projectSummary(record: z.infer<typeof row>, root: ActivityRoot) {
  const updatedAt = Date.parse(record.modified.replace(' ', 'T'));
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) {
    return null;
  }
  const state =
    record.killed === 1
      ? 'finished'
      : record.notFullyIdle === 1 || busy.has(record.status ?? '')
        ? 'running'
        : record.status === 'CASCADE_RUN_STATUS_IDLE' && record.notFullyIdle === 0
          ? 'finished'
          : null;
  return {
    root,
    id: record.id.toLowerCase(),
    title: redactDiagnosticText(record.title?.trim() ?? '').slice(0, 160) || null,
    workspacePath: workspacePath(record.workspaceUris),
    updatedAt,
    parent: SessionActivityRefSchema.shape.id.safeParse(record.parent).data?.toLowerCase() ?? null,
    agent: record.agent?.trim().slice(0, 96) || null,
    state,
  } as const;
}

export type IndexedSession = NonNullable<ReturnType<typeof projectSummary>>;

export type SessionIndexCache = Map<string, { version: string; records: IndexedSession[] }>;

function hasPendingWrites(pathname: string) {
  return ['-wal', '-journal'].some((suffix) => {
    const file = lstatSync(pathname + suffix, { throwIfNoEntry: false });
    return file && (!file.isFile() || file.size > 0);
  });
}

export async function readActivityIndex(
  root: ActivityRoot,
  from: number,
  sessionId?: string,
  cache?: SessionIndexCache,
) {
  const pathname = join(root.dataDir, 'conversation_summaries.db');
  let database: Database.Database | undefined;
  try {
    const file = await lstat(pathname, { bigint: true });
    if (!file.isFile() || relative(pathname, await realpath(pathname)) !== '') {
      cache?.delete(pathname);
      return [];
    }
    const version =
      cache && sessionId && !hasPendingWrites(pathname)
        ? JSON.stringify([
            root.storage,
            root.workspacePath,
            sessionId,
            String(file.dev),
            String(file.ino),
            String(file.size),
            String(file.mtimeNs),
            String(file.ctimeNs),
          ])
        : null;
    const previous = cache?.get(pathname);
    if (previous && previous.version === version) {
      return previous.records;
    }
    cache?.delete(pathname);
    database = new Database(pathname, { readonly: true, fileMustExist: true, timeout: 100 });
    const db = drizzle(database);
    const cutoff = new Date(from).toISOString();
    const rows = db
      .select(selectSummary)
      .from(summaries)
      .where(
        sessionId
          ? or(eq(summaries.id, sessionId), eq(summaries.parent, sessionId))
          : or(
              gte(summaries.modified, cutoff.replace('T', ' ')),
              eq(summaries.status, 'CASCADE_RUN_STATUS_RUNNING'),
              eq(summaries.status, 'CASCADE_RUN_STATUS_BUSY'),
              eq(summaries.notFullyIdle, 1),
            ),
      )
      .orderBy(desc(summaries.modified))
      .limit(sessionId ? 128 : 1024)
      .all();
    const records = rows.flatMap((value) => {
      const parsed = row.safeParse(value);
      const summary = parsed.success ? projectSummary(parsed.data, root) : null;
      return summary ? [summary] : [];
    });
    if (cache && version && !hasPendingWrites(pathname)) {
      cache.set(pathname, { version, records });
    }
    return records;
  } catch {
    cache?.delete(pathname);
    // The client can rotate its index or migrate its schema while Manager is running.
    return [];
  } finally {
    database?.close();
  }
}
