import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { blob, integer, sqliteTable } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import { iterateSqliteQuery } from '@/shared/persistence/database/iterate-sqlite-query';
import {
  decodeGenerationRecord,
  decodeStepTiming,
  estimateCheckpointTokens,
  type GenerationRecord,
  type StepTiming,
} from './conversation-metadata';

export type { ContextCategory, GenerationRecord, StepTiming } from './conversation-metadata';

export interface ConversationDatabase {
  generations: GenerationRecord[];
  times: Map<number, StepTiming>;
  checkpointSteps: number[];
  latestCheckpoint: { stepIndex: number; summaryTokens: number } | null;
}

const generationMetadata = sqliteTable('gen_metadata', {
  index: integer('idx'),
  bytes: blob('data', { mode: 'buffer' }),
});
const steps = sqliteTable('steps', {
  index: integer('idx'),
  bytes: blob('metadata', { mode: 'buffer' }),
  kind: integer('step_type'),
  status: integer('status'),
  payload: blob('step_payload', { mode: 'buffer' }),
});
const indexSchema = z.number().int().nonnegative();
const bytesSchema = z.instanceof(Uint8Array);
const generationRow = z.object({ idx: indexSchema, data: bytesSchema });
const stepRow = z.object({
  idx: indexSchema,
  metadata: bytesSchema.nullable(),
  step_type: z.number().int().nullish(),
  status: z.number().int().nullish(),
});
const columnList = z.array(z.object({ name: z.string() }));
const checkpointRow = z.object({ payload: bytesSchema });

const cache = new Map<string, { fingerprint: string; database: ConversationDatabase }>();
const maxCachedDatabases = 1024;
const checkpointKind = 23;
const completedStep = 3;

function fileFingerprint(pathname: string): string | null {
  const entry = lstatSync(pathname, { throwIfNoEntry: false });
  return entry?.isFile() ? `${entry.mtimeMs}:${entry.size}` : null;
}

function readDatabaseRows(database: Database.Database): ConversationDatabase {
  const db = drizzle(database);
  const columns = new Set(
    columnList.parse(database.pragma('table_info(steps)')).map(({ name }) => name),
  );
  const generations: GenerationRecord[] = [];
  for (const candidate of iterateSqliteQuery<unknown>(
    database,
    db.select().from(generationMetadata).orderBy(generationMetadata.index),
  )) {
    const row = generationRow.safeParse(candidate);
    if (row.success) {
      try {
        generations.push(decodeGenerationRecord(row.data.idx, row.data.data));
      } catch {
        // A partial client record does not invalidate other generations in the conversation.
      }
    }
  }

  const hasStatus = columns.has('status');
  const query = db
    .select({
      index: steps.index,
      bytes: steps.bytes,
      ...(columns.has('step_type') && { kind: steps.kind }),
      ...(hasStatus && { status: steps.status }),
    })
    .from(steps)
    .orderBy(steps.index);
  const times = new Map<number, StepTiming>();
  const checkpointSteps: number[] = [];
  let latestCompletedIndex: number | null = null;
  for (const candidate of iterateSqliteQuery<unknown>(database, query)) {
    const row = stepRow.safeParse(candidate);
    if (!row.success) {
      continue;
    }
    const { idx: index, step_type: kind, status, metadata } = row.data;
    if (kind === checkpointKind) {
      checkpointSteps.push(index);
      if (!hasStatus || status === completedStep) {
        latestCompletedIndex = index;
      }
    }
    if (metadata) {
      try {
        times.set(index, decodeStepTiming(metadata));
      } catch {
        // Timing is optional even when the underlying step was completed.
      }
    }
  }

  let latestCheckpoint: ConversationDatabase['latestCheckpoint'] = null;
  if (latestCompletedIndex !== null) {
    let summaryTokens = 0;
    if (columns.has('step_payload')) {
      try {
        const checkpoint = checkpointRow.safeParse(
          db
            .select({ payload: steps.payload })
            .from(steps)
            .where(eq(steps.index, latestCompletedIndex))
            .get(),
        );
        if (checkpoint.success) {
          summaryTokens = estimateCheckpointTokens(checkpoint.data.payload);
        }
      } catch {
        // The checkpoint index is still evidence when its summary cannot be read.
      }
    }
    latestCheckpoint = { stepIndex: latestCompletedIndex, summaryTokens };
  }
  return { generations, times, checkpointSteps, latestCheckpoint };
}

export function readConversationDatabase(root: string, id: string): ConversationDatabase | null {
  const pathname = join(root, 'conversations', `${id}.db`);
  try {
    const main = fileFingerprint(pathname);
    if (main === null) {
      return null;
    }
    const fingerprint = `${main}|${fileFingerprint(pathname + '-wal') ?? ''}`;
    const cached = cache.get(pathname);
    if (cached?.fingerprint === fingerprint) {
      return cached.database;
    }

    const sqlite = new Database(pathname, { readonly: true, fileMustExist: true, timeout: 1000 });
    try {
      sqlite.pragma('query_only = ON');
      const database = readDatabaseRows(sqlite);
      cache.set(pathname, { fingerprint, database });
      if (cache.size > maxCachedDatabases) {
        const oldest = cache.keys().next();
        if (!oldest.done) {
          cache.delete(oldest.value);
        }
      }
      return database;
    } finally {
      sqlite.close();
    }
  } catch {
    return null;
  }
}
