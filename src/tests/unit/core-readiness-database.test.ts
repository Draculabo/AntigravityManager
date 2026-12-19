import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  checkAccountDatabaseReadable,
  getCloudDb,
} from '@/modules/cloud-account/persistence/cloud-account-db';

const state = vi.hoisted(() => ({ directory: '', file: '' }));
vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});
vi.mock('@/shared/platform/paths', () => ({
  getCloudAccountsDbPath: () => state.file,
}));

beforeEach(() => {
  state.directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-ready-'));
  state.file = path.join(state.directory, 'cloud_accounts.db');
});

afterEach(() => {
  fs.rmSync(state.directory, { recursive: true, force: true });
});

it('does not provision the database during a readiness check', () => {
  expect(checkAccountDatabaseReadable).toThrow();
  expect(fs.existsSync(state.file)).toBe(false);
});

it('does not rewrite a damaged account database', () => {
  fs.writeFileSync(state.file, 'damaged database');
  expect(checkAccountDatabaseReadable).toThrow();
  expect(fs.readFileSync(state.file, 'utf8')).toBe('damaged database');
});

it('accepts an initialized empty account table without acquiring a write lock', () => {
  const { raw } = getCloudDb();
  try {
    raw
      .transaction(() => {
        expect(checkAccountDatabaseReadable).not.toThrow();
      })
      .immediate();
  } finally {
    raw.close();
  }
});
