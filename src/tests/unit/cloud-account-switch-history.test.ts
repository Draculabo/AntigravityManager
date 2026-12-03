import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settings } from '@/shared/persistence/database/schema';
import {
  CLOUD_ACCOUNT_SWITCH_HISTORY_LIMIT,
  type CloudAccountSwitchHistoryEntry,
} from '@/modules/cloud-account/cloud-account-switch-history.schema';
import { getCloudDb } from '@/modules/cloud-account/persistence/cloud-account-db';
import { CloudAccountSettingsStore } from '@/modules/cloud-account/persistence/cloud-account-settings-store';
import {
  listCloudAccountSwitchHistory,
  recordCloudAccountSwitchHistory,
} from '@/modules/cloud-account/persistence/cloud-account-switch-history';

const state = vi.hoisted(() => ({ directory: '' }));
const HISTORY_KEY = 'cloud_account_switch_history_v1';

vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});
vi.mock('@/shared/platform/paths', () => ({
  getCloudAccountsDbPath: () => path.join(state.directory, 'accounts.db'),
}));

function success(timestamp: number): CloudAccountSwitchHistoryEntry {
  return {
    id: randomUUID(),
    accountId: 'account-1',
    durationMs: 10,
    target: 'classic',
    trigger: 'manual',
    timestamp,
    result: 'succeeded',
  };
}

describe('persisted cloud account switch history', () => {
  beforeEach(async () => {
    state.directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agm-switch-history-'));
  });

  afterEach(async () => {
    await fs.rm(state.directory, { recursive: true, force: true });
  });

  it('persists only the 50 latest switch results and replaces a duplicate diagnostic ID', () => {
    expect(listCloudAccountSwitchHistory()).toEqual([]);
    const original = success(100);
    const attempts = [
      ...Array.from({ length: CLOUD_ACCOUNT_SWITCH_HISTORY_LIMIT + 2 }, (_, i) => success(i)),
      original,
    ];
    for (const attempt of attempts) {
      recordCloudAccountSwitchHistory(attempt);
    }
    expect(listCloudAccountSwitchHistory()).toEqual(attempts.slice(-50).reverse());
    expect(CloudAccountSettingsStore.readSetting(HISTORY_KEY)).toEqual(
      attempts.slice(-50).reverse(),
    );

    const failed = {
      ...original,
      timestamp: 101,
      accountId: null,
      result: 'failed',
      stage: 'management-transport',
    } satisfies CloudAccountSwitchHistoryEntry;
    recordCloudAccountSwitchHistory(failed);
    expect(listCloudAccountSwitchHistory()).toEqual([
      failed,
      ...attempts
        .slice(-50)
        .reverse()
        .filter((attempt) => attempt.id !== original.id),
    ]);
  });

  it.each(['malformed JSON', 'unsupported value', 'only invalid entries'])(
    'reports %s and recovers on the next result',
    (shape) => {
      if (shape === 'malformed JSON') {
        const { raw, orm } = getCloudDb();
        try {
          orm.insert(settings).values({ key: HISTORY_KEY, value: '{' }).run();
        } finally {
          raw.close();
        }
      } else {
        CloudAccountSettingsStore.setSetting(
          HISTORY_KEY,
          shape === 'unsupported value' ? {} : ['invalid'],
        );
      }
      expect(() => listCloudAccountSwitchHistory()).toThrow();

      const attempt = success(10);
      recordCloudAccountSwitchHistory(attempt);
      expect(listCloudAccountSwitchHistory()).toEqual([attempt]);
    },
  );

  it('retains valid rows while dropping corrupted metadata and duplicate rows', () => {
    const first = success(11);
    const second = success(10);
    CloudAccountSettingsStore.setSetting(HISTORY_KEY, [
      { ...first, email: 'private@example.test' },
      first,
      { ...success(12), accountId: 'private@example.test' },
      { ...success(13), durationMs: -1 },
      second,
      second,
    ]);
    expect(listCloudAccountSwitchHistory()).toEqual([first, second]);

    const newest = success(14);
    recordCloudAccountSwitchHistory(newest);
    expect(CloudAccountSettingsStore.readSetting(HISTORY_KEY)).toEqual([newest, first, second]);
  });
});
