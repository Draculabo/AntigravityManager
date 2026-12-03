import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { TrafficAuditRepository } from '@/modules/proxy-gateway/audit/traffic-audit.repository';
import {
  auditPayloadChunks,
  upstreamAttempts,
} from '@/modules/proxy-gateway/audit/traffic-audit.schema';
import { UpstreamAttemptTimingSchema } from '@/modules/proxy-gateway/audit/upstream-attempt-timing';

vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return {
    default: createRequire(import.meta.url)(process.env.AGM_TEST_SQLITE_MODULE ?? 'better-sqlite3'),
  };
});

const timing = {
  version: 1,
  uploadFinishedMs: 0,
  responseHeadersMs: 20,
  firstByteMs: 21,
  firstUsableOutputMs: null,
} as const;
const directories: string[] = [];
const repositories = new Set<TrafficAuditRepository>();
function open(databasePath: string) {
  const repository = new TrafficAuditRepository(databasePath, 0);
  repositories.add(repository);
  return repository;
}
function close(repository: TrafficAuditRepository) {
  repository.execute({ operation: 'shutdown', payload: null });
  repositories.delete(repository);
}
afterEach(() => {
  for (const repository of repositories) {
    close(repository);
  }
  for (const directory of directories.splice(0)) {
    const target = path.resolve(directory);
    if (
      path.dirname(target) !== path.resolve(os.tmpdir()) ||
      !path.basename(target).startsWith('agm-attempt-timing-')
    ) {
      throw new Error('Unexpected cleanup target');
    }
    fs.rmSync(target, { recursive: true, force: true });
  }
});

it('upgrades populated v6, preserves a readable restorable backup, and reopens stored timing', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-attempt-timing-'));
  directories.push(directory);
  const databasePath = path.join(directory, 'audit.db');
  // The fixture was initialized by the v6 schema at 3768a0c2d.
  fs.copyFileSync('src/tests/fixtures/traffic-audit-v6.db', databasePath);
  let repository = open(databasePath);
  expect(repository.execute({ operation: 'detail', payload: { id: 'parent' } })).toMatchObject({
    attempts: [{ id: 'attempt', timing: null }],
  });
  const backups = fs
    .readdirSync(directory)
    .filter((file) => file.startsWith('audit.db.schema-v6-backup-'));
  expect(backups).toHaveLength(1);
  const backupPath = path.join(directory, backups[0]!);
  const backup = new Database(backupPath, { readonly: true });
  try {
    const orm = drizzle(backup);
    expect(backup.pragma('user_version', { simple: true })).toBe(6);
    expect(
      orm.select({ payload: auditPayloadChunks.payload }).from(auditPayloadChunks).get(),
    ).toEqual({ payload: Buffer.from('fixture') });
    expect(
      orm
        .select({ id: upstreamAttempts.id, outcome: upstreamAttempts.outcome })
        .from(upstreamAttempts)
        .get(),
    ).toEqual({ id: 'attempt', outcome: 'completed' });
  } finally {
    backup.close();
  }
  repository.execute({
    operation: 'completeAttempt',
    payload: {
      id: 'attempt',
      completedAt: 50,
      durationMs: 49,
      error: null,
      outcome: 'completed',
      responseHeaders: '{}',
      responsePartial: 0,
      status: 200,
      inputTokens: null,
      outputTokens: null,
      cachedTokens: null,
      reasoningTokens: null,
      timing,
    },
  });
  close(repository);
  repository = open(databasePath);
  expect(repository.execute({ operation: 'detail', payload: { id: 'parent' } })).toMatchObject({
    attempts: [{ timing }],
  });
  expect(
    fs.readdirSync(directory).filter((file) => file.startsWith('audit.db.schema-v6-backup-')),
  ).toEqual(backups);
  close(repository);
  const restoredPath = path.join(directory, 'restored.db');
  fs.copyFileSync(backupPath, restoredPath);
  repository = open(restoredPath);
  expect(repository.execute({ operation: 'detail', payload: { id: 'parent' } })).toMatchObject({
    attempts: [{ id: 'attempt', timing: null }],
    bodies: [{ storedBytes: 7 }],
  });
  close(repository);
  const future = new Database(databasePath);
  future.pragma('user_version=9');
  future.close();
  expect(() => open(databasePath)).toThrow('Unsupported traffic audit schema version: 9');
  const unchanged = new Database(databasePath, { readonly: true });
  try {
    expect(unchanged.pragma('user_version', { simple: true })).toBe(9);
    expect(
      drizzle(unchanged)
        .select({ timingJson: upstreamAttempts.timingJson })
        .from(upstreamAttempts)
        .get(),
    ).toEqual({ timingJson: JSON.stringify(timing) });
  } finally {
    unchanged.close();
  }
});

it.each([-1, 0.5, Infinity, NaN])('rejects invalid observed milliseconds %s', (value) => {
  expect(UpstreamAttemptTimingSchema.safeParse({ ...timing, firstByteMs: value }).success).toBe(
    false,
  );
});
