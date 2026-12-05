import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { expect, it, vi } from 'vitest';
import {
  syncStateServiceMachineIdValue,
  syncTelemetryServiceMachineIdValue,
} from '@/modules/identity-profile/ipc/handler';
import { itemTable } from '@/shared/persistence/database/schema';

vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});

it.each([
  ['storage.serviceMachineId', syncStateServiceMachineIdValue],
  ['telemetry.serviceMachineId', syncTelemetryServiceMachineIdValue],
] as const)('retries a busy schema initialization before writing %s', (key, sync) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-identity-sqlite-'));
  const dbPath = path.join(directory, 'state.vscdb');
  const locked = Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
  const prepare = vi.spyOn(Database.prototype, 'prepare').mockImplementationOnce(() => {
    throw locked;
  });

  try {
    sync('fixture-service-machine-id', dbPath);
    const database = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      expect(drizzle(database).select().from(itemTable).all()).toEqual([
        { key, value: 'fixture-service-machine-id' },
      ]);
    } finally {
      database.close();
    }
  } finally {
    prepare.mockRestore();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
