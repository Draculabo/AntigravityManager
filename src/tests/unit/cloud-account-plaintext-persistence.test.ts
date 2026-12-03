import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { applyOAuthRecoveryRecord } from '@/modules/cloud-account/persistence/oauth-recovery-apply';
import { OAuthRecoveryJournal } from '@/modules/cloud-account/persistence/oauth-recovery-journal';
import {
  commitOAuthRecoveryRecord,
  recoverOAuthJournal,
} from '@/modules/cloud-account/persistence/oauth-recovery-service';
import { CloudAccountSettingsStore } from '@/modules/cloud-account/persistence/cloud-account-settings-store';
import { upsertCloudAccountsAtomically } from '@/modules/cloud-account/persistence/cloud-account-batch-writer';
import type { CloudAccount } from '@/modules/cloud-account/types';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';
import {
  cloudAccountStoreAdapter,
  type AccountLeaseUpstream,
} from '@/server/gateway/modules/account-lease/interfaces/account-lease-adapters';
import {
  CloudAccountRefreshWriteback,
  captureTokenWriteGuard,
} from '@/modules/cloud-account/services/cloud-account-refresh-writeback';
import * as security from '@/shared/security/security';
import {
  decryptParsedPayloadWithKey,
  ENCRYPTED_PAYLOAD_VERSION_PREFIX,
  encryptWithKey,
  parseEncryptedPayload,
} from '@/shared/security/crypto';

const state = vi.hoisted(() => ({ directory: '' }));
vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});
vi.mock('@/shared/platform/paths', () => ({
  getCloudAccountsDbPath: () => path.join(state.directory, 'cloud_accounts.db'),
}));
vi.mock('@/server/main', () => ({
  replaceNestServerAccountLeaseToken: vi.fn(),
  updateNestServerAccountLeaseOAuthHealth: vi.fn(),
  reloadNestServerAccountLeaseCache: vi.fn(async () => {}),
}));

function account(): CloudAccount {
  return {
    id: 'account-one',
    provider: 'google',
    email: 'test@example.com',
    token: {
      access_token: 'access-one',
      refresh_token: 'refresh-one',
      expires_in: 3600,
      expiry_timestamp: 4102444800,
      token_type: 'Bearer',
    },
    quota: { models: {} },
    health: { oauth: { refresh_blocked: false } },
    created_at: 1700000000,
    last_used: 1700000001,
  };
}

beforeEach(() => {
  state.directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-plain-accounts-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(state.directory, { recursive: true, force: true });
});

describe('plaintext cloud-account persistence', () => {
  it('bounds retries when conditional OAuth health writes keep conflicting', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const compare = vi.spyOn(CloudAccountRepo, 'compareAndUpdateHealth').mockResolvedValue(false);
    const { CloudAccountHealthService } =
      await import('@/modules/cloud-account/services/CloudAccountHealthService');
    await expect(
      CloudAccountHealthService.mutateHealth(
        first.id,
        () => ({
          oauth: { refresh_blocked: false, invalid_grant_count: 1 },
        }),
        { expectedToken: first.token },
      ),
    ).rejects.toThrow('Account health could not be updated');
    expect(compare).toHaveBeenCalledTimes(3);
    expect((await CloudAccountRepo.getAccount(first.id))?.health).toEqual(first.health);
  });
  it('retries OAuth health update after a concurrent project change', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const compare = CloudAccountRepo.compareAndUpdateHealth.bind(CloudAccountRepo);
    vi.spyOn(CloudAccountRepo, 'compareAndUpdateHealth').mockImplementationOnce(async (...args) => {
      await CloudAccountRepo.updateToken(first.id, { ...first.token, project_id: 'new-project' });
      return compare(...args);
    });
    const { CloudAccountHealthService } =
      await import('@/modules/cloud-account/services/CloudAccountHealthService');
    await CloudAccountHealthService.mutateHealth(
      first.id,
      () => ({
        oauth: { refresh_blocked: false, invalid_grant_count: 1 },
      }),
      { expectedToken: first.token },
    );
    const current = await CloudAccountRepo.getAccount(first.id);
    expect(current?.token.project_id).toBe('new-project');
    expect(current?.health?.oauth?.invalid_grant_count).toBe(1);
  });
  it('records OAuth health when only project metadata changed', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    await CloudAccountRepo.updateToken(first.id, { ...first.token, project_id: 'new-project' });
    const { CloudAccountHealthService } =
      await import('@/modules/cloud-account/services/CloudAccountHealthService');
    await CloudAccountHealthService.mutateHealth(
      first.id,
      () => ({
        oauth: { refresh_blocked: false, invalid_grant_count: 1 },
      }),
      { expectedToken: first.token },
    );
    const current = await CloudAccountRepo.getAccount(first.id);
    expect(current?.token.project_id).toBe('new-project');
    expect(current?.health?.oauth?.invalid_grant_count).toBe(1);
  });
  it('rejects a health commit when reauthorization wins immediately before the SQLite compare', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const replacement = { ...first.token, refresh_token: 'replacement-refresh' };
    const compare = CloudAccountRepo.compareAndUpdateHealth.bind(CloudAccountRepo);
    vi.spyOn(CloudAccountRepo, 'compareAndUpdateHealth').mockImplementationOnce(async (...args) => {
      await CloudAccountRepo.updateToken(first.id, replacement);
      return compare(...args);
    });
    const { CloudAccountHealthService } =
      await import('@/modules/cloud-account/services/CloudAccountHealthService');
    await expect(
      CloudAccountHealthService.mutateHealth(
        first.id,
        () => ({
          oauth: { refresh_blocked: true, invalid_grant_count: 2 },
        }),
        { expectedToken: first.token },
      ),
    ).rejects.toThrow('Account credentials changed during health update');
    const current = await CloudAccountRepo.getAccount(first.id);
    expect(current?.token).toEqual(replacement);
    expect(current?.health).toEqual(first.health);
  });
  it('conditionally updates health only while token and health remain unchanged', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const next = { oauth: { refresh_blocked: false, invalid_grant_count: 1 } };
    expect(
      await CloudAccountRepo.compareAndUpdateHealth(first.id, first.token, first.health, next),
    ).toBe(true);
    const replacement = { ...first.token, refresh_token: 'replacement' };
    await CloudAccountRepo.updateToken(first.id, replacement);
    expect(
      await CloudAccountRepo.compareAndUpdateHealth(first.id, first.token, next, undefined),
    ).toBe(false);
    expect((await CloudAccountRepo.getAccount(first.id))?.health).toEqual(next);
  });
  it('does not resurrect an account deleted during recovery commit', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    };
    const compare = CloudAccountRepo.compareAndUpdateToken.bind(CloudAccountRepo);
    vi.spyOn(CloudAccountRepo, 'compareAndUpdateToken').mockImplementationOnce(async (...args) => {
      await CloudAccountRepo.removeAccount(first.id);
      return compare(...args);
    });

    expect(await applyOAuthRecoveryRecord(record)).toBe('missing');
    expect(await CloudAccountRepo.getAccount(first.id)).toBeUndefined();
  });
  it('preserves concurrent project changes when replaying OAuth recovery', async () => {
    const first = account();
    first.token.project_id = 'old-project';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    };
    const compare = CloudAccountRepo.compareAndUpdateToken.bind(CloudAccountRepo);
    vi.spyOn(CloudAccountRepo, 'compareAndUpdateToken').mockImplementationOnce(async (...args) => {
      await CloudAccountRepo.updateToken(first.id, { ...first.token, project_id: 'new-project' });
      return compare(...args);
    });

    expect(await applyOAuthRecoveryRecord(record)).toBe('applied');
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual({
      ...record.token,
      project_id: 'new-project',
    });
  });
  it('recovers a journal after cleanup fails following a journaled commit', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });
    const journal = new OAuthRecoveryJournal(path.join(state.directory, 'oauth-recovery'));
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    };
    vi.spyOn(journal, 'remove').mockRejectedValueOnce(new Error('cleanup unavailable'));
    await expect(commitOAuthRecoveryRecord(journal, record)).rejects.toThrow('cleanup unavailable');
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(record.token);
    expect(await journal.readAll()).toHaveLength(1);
    await CloudAccountRepo.init();
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(record.token);
    expect(await journal.readAll()).toEqual([]);
  });
  it('does not mutate SQLite when journal persistence fails', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const journal = new OAuthRecoveryJournal(path.join(state.directory, 'oauth-recovery'));
    vi.spyOn(journal, 'append').mockRejectedValueOnce(new Error('journal unavailable'));
    const compare = vi.spyOn(CloudAccountRepo, 'compareAndUpdateToken');
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    };
    await expect(commitOAuthRecoveryRecord(journal, record)).rejects.toThrow('journal unavailable');
    expect(compare).not.toHaveBeenCalled();
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(first.token);
  });
  it('preserves the journal and a concurrent reauthorization during journaled commit', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });
    const journal = new OAuthRecoveryJournal(path.join(state.directory, 'oauth-recovery'));
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    };
    const replacement = {
      ...first.token,
      access_token: 'replacement-access',
      refresh_token: 'replacement-refresh',
    };
    const compare = CloudAccountRepo.compareAndUpdateToken.bind(CloudAccountRepo);
    vi.spyOn(CloudAccountRepo, 'compareAndUpdateToken').mockImplementationOnce(async (...args) => {
      await CloudAccountRepo.updateToken(first.id, replacement);
      return compare(...args);
    });

    await expect(commitOAuthRecoveryRecord(journal, record)).rejects.toThrow(
      'manual resolution: conflict',
    );
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(replacement);
    expect((await journal.readAll()).map((entry) => entry.record)).toEqual([record]);
  });
  it('journals before committing a rotated token and preserves it when SQLite fails', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });
    const journal = new OAuthRecoveryJournal(path.join(state.directory, 'oauth-recovery'));
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    };
    const compare = vi
      .spyOn(CloudAccountRepo, 'compareAndUpdateToken')
      .mockRejectedValueOnce(new Error('SQLite unavailable'));
    await expect(commitOAuthRecoveryRecord(journal, record)).rejects.toThrow('SQLite unavailable');
    expect((await journal.readAll()).map((entry) => entry.record)).toEqual([record]);
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(first.token);
    compare.mockRestore();
    await CloudAccountRepo.init();
    expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect(await journal.readAll()).toEqual([]);
  });
  it('replays idempotently when recovery preserves a newer existing id token', async () => {
    const first = account();
    first.token.id_token = 'existing-id';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: {
        ...first.token,
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        id_token: undefined,
      },
    };
    expect(await applyOAuthRecoveryRecord(record)).toBe('applied');
    expect((await CloudAccountRepo.getAccount(first.id))?.token.id_token).toBe('existing-id');
    expect(await applyOAuthRecoveryRecord(record)).toBe('applied');
  });
  it('replays an encrypted journal into SQLite before removing the record', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });
    const journal = new OAuthRecoveryJournal(path.join(state.directory, 'recovery'));
    await journal.append({
      version: 1,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    });
    await recoverOAuthJournal(new OAuthRecoveryJournal(path.join(state.directory, 'recovery')));
    expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect(await journal.readAll()).toEqual([]);
  });

  it('recovers a pending journal on repository initialization', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });
    const journal = new OAuthRecoveryJournal(path.join(state.directory, 'oauth-recovery'));
    await journal.append({
      version: 1,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    });
    await CloudAccountRepo.init();
    expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect(await journal.readAll()).toEqual([]);
  });

  it('fails initialization without altering account data when a recovery record is corrupt', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const directory = path.join(state.directory, 'oauth-recovery');
    fs.mkdirSync(directory);
    const file = path.join(directory, '00000000-0000-4000-8000-000000000000.recovery');
    fs.writeFileSync(file, 'corrupt');

    await expect(CloudAccountRepo.init()).rejects.toThrow('Invalid OAuth recovery journal entry');
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(first.token);
    expect(fs.readFileSync(file, 'utf8')).toBe('corrupt');
  });

  it('does not resurrect a deleted account during startup recovery', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });
    const journal = new OAuthRecoveryJournal(path.join(state.directory, 'oauth-recovery'));
    const name = await journal.append({
      version: 1,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    });
    await CloudAccountRepo.removeAccount(first.id);
    await expect(CloudAccountRepo.init()).resolves.toBeUndefined();
    expect(await CloudAccountRepo.getAccount(first.id)).toBeUndefined();
    expect((await journal.readAll()).map((entry) => entry.name)).toEqual([name]);
  });

  it.each(['cleanup-failure', 'reauthorization'] as const)(
    'preserves the journal safely after %s',
    async (scenario) => {
      const first = account();
      await CloudAccountRepo.init();
      await CloudAccountRepo.addAccount(first);
      const key = Buffer.alloc(32, 9);
      vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
      vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
      vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
        const payload = parseEncryptedPayload(value);
        if (!payload) {
          throw new Error('Invalid encrypted data');
        }
        return decryptParsedPayloadWithKey(key, payload);
      });
      const journal = new OAuthRecoveryJournal(path.join(state.directory, 'recovery'));
      const name = await journal.append({
        version: 1,
        accountId: first.id,
        expected: {
          access_token: first.token.access_token,
          refresh_token: first.token.refresh_token,
        },
        token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
      });
      if (scenario === 'cleanup-failure') {
        vi.spyOn(journal, 'remove').mockRejectedValueOnce(new Error('cleanup failed'));
        await expect(recoverOAuthJournal(journal)).rejects.toThrow('cleanup failed');
        expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe(
          'rotated-refresh',
        );
        expect(await journal.readAll()).toHaveLength(1);
        await recoverOAuthJournal(journal);
        expect(await journal.readAll()).toEqual([]);
      } else {
        const replacement = {
          ...first.token,
          access_token: 'replacement-access',
          refresh_token: 'replacement-refresh',
        };
        await CloudAccountRepo.updateToken(first.id, replacement);
        expect(await recoverOAuthJournal(journal)).toEqual(new Map([[first.id, 'conflict']]));
        expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(replacement);
        expect((await journal.readAll()).map((entry) => entry.name)).toEqual([name]);
      }
    },
  );

  it('preserves reauthorization racing with OAuth recovery', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const replacement = {
      ...first.token,
      access_token: 'replacement-access',
      refresh_token: 'replacement-refresh',
    };
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    };
    const compare = CloudAccountRepo.compareAndUpdateToken.bind(CloudAccountRepo);
    vi.spyOn(CloudAccountRepo, 'compareAndUpdateToken').mockImplementationOnce(async (...args) => {
      await CloudAccountRepo.updateToken(first.id, replacement);
      return compare(...args);
    });

    expect(await applyOAuthRecoveryRecord(record)).toBe('conflict');
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(replacement);
  });

  it('replays OAuth recovery atomically without overwriting a replacement account', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const record = {
      version: 1 as const,
      accountId: first.id,
      expected: {
        access_token: first.token.access_token,
        refresh_token: first.token.refresh_token,
      },
      token: { ...first.token, access_token: 'rotated-access', refresh_token: 'rotated-refresh' },
    };
    expect(await applyOAuthRecoveryRecord(record)).toBe('applied');
    expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect(await applyOAuthRecoveryRecord(record)).toBe('applied');
    const replacement = {
      ...first.token,
      access_token: 'replacement-access',
      refresh_token: 'replacement-refresh',
    };
    await CloudAccountRepo.updateToken(first.id, replacement);
    expect(await applyOAuthRecoveryRecord(record)).toBe('conflict');
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(replacement);
    expect(await applyOAuthRecoveryRecord({ ...record, accountId: 'missing' })).toBe('missing');
  });
  it('recovers a journaled rotated token in a new lease owner after persistence fails', async () => {
    const first = account();
    first.token.expiry_timestamp = 1;
    first.token.project_id = 'project';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);

    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });

    const store = {
      ...cloudAccountStoreAdapter,
      compareAndUpdateToken: vi.fn(async () => {
        throw new Error('SQLite disk I/O error');
      }),
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(async () => ({
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
      })),
      fetchProjectId: vi.fn(),
      normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
    };

    const service = new AccountLeaseService(store, upstream);
    await service.loadAccounts();
    const leased = await service.getNextToken({ targetAccountId: first.id });
    expect(leased?.token.refresh_token).toBe('rotated-refresh');
    await expect(service.onModuleDestroy()).rejects.toThrow('SQLite disk I/O error');

    expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe('refresh-one');

    const restarted = new AccountLeaseService(cloudAccountStoreAdapter, upstream);
    await restarted.loadAccounts();

    expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect((await restarted.getNextToken({ targetAccountId: first.id }))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect(upstream.refreshAccessToken).toHaveBeenCalledTimes(1);
    await restarted.onModuleDestroy();
  });
  it('preserves reauthorization when a new lease owner recovers a failed persistence journal', async () => {
    const first = account();
    first.token.expiry_timestamp = 1;
    first.token.project_id = 'project';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);

    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });

    const store = {
      ...cloudAccountStoreAdapter,
      compareAndUpdateToken: vi.fn(async () => {
        throw new Error('SQLite write failed');
      }),
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(async () => ({
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
      })),
      fetchProjectId: vi.fn(),
      normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
    };

    const service = new AccountLeaseService(store, upstream);
    await service.loadAccounts();
    await service.getNextToken({ targetAccountId: first.id });
    await expect(service.onModuleDestroy()).rejects.toThrow('SQLite write failed');

    const reauthorized = {
      ...first.token,
      access_token: 'reauth-access',
      refresh_token: 'reauth-refresh',
      expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
    };
    await CloudAccountRepo.updateToken(first.id, reauthorized);

    const restarted = new AccountLeaseService(cloudAccountStoreAdapter, upstream);
    await expect(restarted.loadAccounts()).resolves.toBe(0);
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(reauthorized);
  });
  it('preserves deletion when a new lease owner recovers a failed persistence journal', async () => {
    const first = account();
    first.token.expiry_timestamp = 1;
    first.token.project_id = 'project';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);

    const key = Buffer.alloc(32, 9);
    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({ state: 'secure' });
    vi.spyOn(security, 'encrypt').mockImplementation(async (value) => encryptWithKey(key, value));
    vi.spyOn(security, 'decrypt').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid encrypted data');
      }
      return decryptParsedPayloadWithKey(key, payload);
    });

    const store = {
      ...cloudAccountStoreAdapter,
      compareAndUpdateToken: vi.fn(async () => {
        throw new Error('SQLite write failed');
      }),
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(async () => ({
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
      })),
      fetchProjectId: vi.fn(),
      normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
    };

    const service = new AccountLeaseService(store, upstream);
    await service.loadAccounts();
    await service.getNextToken({ targetAccountId: first.id });
    await expect(service.onModuleDestroy()).rejects.toThrow('SQLite write failed');

    await CloudAccountRepo.removeAccount(first.id);

    const restarted = new AccountLeaseService(cloudAccountStoreAdapter, upstream);
    await expect(restarted.loadAccounts()).resolves.toBe(0);
    expect(await CloudAccountRepo.getAccount(first.id)).toBeUndefined();
  });
  it('persists a failed rotated token before clean shutdown when storage recovers', async () => {
    const first = account();
    first.token.expiry_timestamp = 1;
    first.token.project_id = 'project';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    let attempts = 0;
    const store = {
      ...cloudAccountStoreAdapter,
      compareAndUpdateToken: async (
        ...args: Parameters<typeof cloudAccountStoreAdapter.compareAndUpdateToken>
      ) => {
        if (++attempts === 1) {
          throw new Error('temporary failure');
        }
        return cloudAccountStoreAdapter.compareAndUpdateToken(...args);
      },
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(async () => ({
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
      })),
      fetchProjectId: vi.fn(),
      normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
    };
    const service = new AccountLeaseService(store, upstream);
    await service.loadAccounts();
    await service.getNextToken({ targetAccountId: first.id });
    await service.onModuleDestroy();
    expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    const restarted = new AccountLeaseService(cloudAccountStoreAdapter, upstream);
    await restarted.loadAccounts();
    expect((await restarted.getNextToken({ targetAccountId: first.id }))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect(upstream.refreshAccessToken).toHaveBeenCalledTimes(1);
    await restarted.onModuleDestroy();
  });
  it.each([false, true])(
    'handles reauthorization %s after refresh and project writes both fail',
    async (reauthorize) => {
      const first = account();
      first.token.expiry_timestamp = 1;
      first.token.project_id = undefined;
      await CloudAccountRepo.init();
      await CloudAccountRepo.addAccount(first);
      let fail = true;
      let firstWriteFailed = false;
      const store = {
        ...cloudAccountStoreAdapter,
        getAccount: async (id: string) => {
          if (fail && firstWriteFailed) {
            throw new Error('storage unavailable');
          }
          return cloudAccountStoreAdapter.getAccount(id);
        },
        compareAndUpdateToken: async (
          ...args: Parameters<typeof cloudAccountStoreAdapter.compareAndUpdateToken>
        ) => {
          if (fail) {
            firstWriteFailed = true;
            throw new Error('storage unavailable');
          }
          return cloudAccountStoreAdapter.compareAndUpdateToken(...args);
        },
      };
      const upstream: AccountLeaseUpstream = {
        fetchQuota: vi.fn(),
        refreshAccessToken: vi.fn(async () => ({
          access_token: 'rotated-access',
          refresh_token: 'rotated-refresh',
          expires_in: 3600,
          token_type: 'Bearer',
        })),
        fetchProjectId: vi.fn(async () => 'discovered-project'),
        normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
      };
      const service = new AccountLeaseService(store, upstream);
      await service.loadAccounts();
      await service.getNextToken({ targetAccountId: first.id });
      await expect(service.onModuleDestroy()).rejects.toThrow('storage unavailable');
      const replacement = {
        ...first.token,
        access_token: 'reauthorized-access',
        refresh_token: 'reauthorized-refresh',
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        project_id: 'replacement-project',
      };
      if (reauthorize) {
        await CloudAccountRepo.updateToken(first.id, replacement);
      }
      fail = false;
      await service.reloadAllAccountsOrThrow();
      const expected = reauthorize ? 'reauthorized-refresh' : 'rotated-refresh';
      expect((await CloudAccountRepo.getAccount(first.id))?.token.refresh_token).toBe(expected);
      expect((await service.getNextToken({ targetAccountId: first.id }))?.token.refresh_token).toBe(
        expected,
      );
      expect(upstream.refreshAccessToken).toHaveBeenCalledTimes(1);
    },
  );
  it('does not reload stale OAuth credentials after persistent write conflicts', async () => {
    const first = account();
    first.token.expiry_timestamp = 1;
    first.token.project_id = 'project';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const store = { ...cloudAccountStoreAdapter, compareAndUpdateToken: vi.fn(async () => false) };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(async () => ({
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
      })),
      fetchProjectId: vi.fn(),
      normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
    };
    const service = new AccountLeaseService(store, upstream);
    await service.loadAccounts();
    await service.getNextToken({ targetAccountId: first.id });
    await expect(service.onModuleDestroy()).rejects.toThrow('account changed during update');
    await expect(service.reloadAllAccountsOrThrow()).rejects.toThrow();
    expect((await service.getNextToken({ targetAccountId: first.id }))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect(upstream.refreshAccessToken).toHaveBeenCalledTimes(1);
  });
  it('retains a rotated refresh token across cache reload after a persistence failure', async () => {
    const first = account();
    first.token.expiry_timestamp = 1;
    first.token.project_id = 'project';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    let fail = true;
    const store = {
      ...cloudAccountStoreAdapter,
      compareAndUpdateToken: async (
        ...args: Parameters<typeof cloudAccountStoreAdapter.compareAndUpdateToken>
      ) => {
        if (fail) {
          throw new Error('storage unavailable');
        }
        return cloudAccountStoreAdapter.compareAndUpdateToken(...args);
      },
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(async () => ({
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
      })),
      fetchProjectId: vi.fn(),
      normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
    };
    const service = new AccountLeaseService(store, upstream);
    await service.loadAccounts();
    expect((await service.getNextToken({ targetAccountId: first.id }))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    await expect(service.onModuleDestroy()).rejects.toThrow('storage unavailable');
    fail = false;
    await service.reloadAllAccountsOrThrow();
    expect((await service.getNextToken({ targetAccountId: first.id }))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    expect(upstream.refreshAccessToken).toHaveBeenCalledTimes(1);
  });
  it('preserves a concurrent project change while saving a rotated lease token', async () => {
    const first = account();
    first.token.expiry_timestamp = 1;
    first.token.project_id = 'old-project';
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    let entered!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const store = {
      ...cloudAccountStoreAdapter,
      compareAndUpdateToken: async (
        ...args: Parameters<typeof cloudAccountStoreAdapter.compareAndUpdateToken>
      ) => {
        if (++calls === 1) {
          entered();
          await resume;
        }
        return cloudAccountStoreAdapter.compareAndUpdateToken(...args);
      },
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(async () => ({
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
      })),
      fetchProjectId: vi.fn(),
      normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
    };
    const service = new AccountLeaseService(store, upstream);
    await service.loadAccounts();
    expect((await service.getNextToken({ targetAccountId: first.id }))?.token.refresh_token).toBe(
      'rotated-refresh',
    );
    await waiting;
    await CloudAccountRepo.updateToken(first.id, { ...first.token, project_id: 'new-project' });
    release();
    await service.onModuleDestroy();
    const saved = await CloudAccountRepo.getAccount(first.id);
    expect(saved?.token.refresh_token).toBe('rotated-refresh');
    expect(saved?.token.project_id).toBe('new-project');
  });

  it.each([false, true])(
    'persists lease token rotation without overwriting replacement: %s',
    async (replace) => {
      const first = account();
      first.token.expiry_timestamp = 1;
      first.token.project_id = 'project';
      await CloudAccountRepo.init();
      await CloudAccountRepo.addAccount(first);
      let release!: () => void;
      let entered!: () => void;
      const waiting = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const upstream: AccountLeaseUpstream = {
        fetchQuota: vi.fn(),
        refreshAccessToken: vi.fn(async () => ({
          access_token: 'rotated-access',
          refresh_token: 'rotated-refresh',
          expires_in: 3600,
          token_type: 'Bearer',
        })),
        fetchProjectId: vi.fn(),
        normalizeRefreshedOAuthClientKey: vi.fn((token) => token.oauth_client_key),
      };
      const store = {
        ...cloudAccountStoreAdapter,
        compareAndUpdateToken: async (
          ...args: Parameters<typeof cloudAccountStoreAdapter.compareAndUpdateToken>
        ) => {
          entered();
          await resume;
          return cloudAccountStoreAdapter.compareAndUpdateToken(...args);
        },
      };
      const service = new AccountLeaseService(store, upstream);
      await service.loadAccounts();
      const lease = await service.getNextToken({ targetAccountId: first.id });
      expect(lease?.token.refresh_token).toBe('rotated-refresh');
      await waiting;
      const replacement = {
        ...first.token,
        access_token: 'replacement-access',
        refresh_token: 'replacement-refresh',
      };
      if (replace) {
        await CloudAccountRepo.updateToken(first.id, replacement);
      }
      release();
      await service.onModuleDestroy();
      const saved = await CloudAccountRepo.getAccount(first.id);
      expect(saved?.token.refresh_token).toBe(replace ? 'replacement-refresh' : 'rotated-refresh');
      expect(saved?.token.access_token).toBe(replace ? 'replacement-access' : 'rotated-access');
    },
  );

  it('atomically accepts a rotated token and rejects a stale snapshot', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const rotated = {
      ...first.token,
      access_token: 'rotated-access',
      refresh_token: 'rotated-refresh',
    };
    expect(await CloudAccountRepo.compareAndUpdateToken(first.id, first.token, rotated)).toBe(true);
    const replacement = {
      ...rotated,
      access_token: 'reauthorized-access',
      refresh_token: 'reauthorized-refresh',
    };
    await CloudAccountRepo.updateToken(first.id, replacement);
    expect(await CloudAccountRepo.compareAndUpdateToken(first.id, rotated, first.token)).toBe(
      false,
    );
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(replacement);
    expect(await CloudAccountRepo.compareAndUpdateToken('missing', first.token, rotated)).toBe(
      false,
    );
  });

  it('accepts an unchanged full-token guard across omitted optional fields', async () => {
    const initial = account();
    initial.token.project_id = undefined;
    initial.token.session_id = undefined;
    await CloudAccountRepo.addAccount(initial);
    await CloudAccountRepo.updateToken(
      initial.id,
      { ...initial.token, project_id: 'discovered-project' },
      captureTokenWriteGuard(initial),
    );
    expect((await CloudAccountRepo.getAccount(initial.id))?.token.project_id).toBe(
      'discovered-project',
    );
  });
  it.each(['project', 'session', 'expiry'] as const)(
    'does not replace a newer %s field with a whole-token project/backfill write',
    async (field) => {
      const initial = account();
      await CloudAccountRepo.addAccount(initial);
      const guard = captureTokenWriteGuard(initial);
      const replacement = structuredClone(initial.token);
      if (field === 'project') {
        replacement.project_id = 'new-project';
      }
      if (field === 'session') {
        replacement.session_id = 'new-session';
      }
      if (field === 'expiry') {
        replacement.expiry_timestamp++;
      }
      await CloudAccountRepo.updateToken(initial.id, replacement);
      await expect(
        CloudAccountRepo.updateToken(
          initial.id,
          { ...initial.token, oauth_client_key: 'backfill-client' },
          guard,
        ),
      ).rejects.toMatchObject({ name: 'CloudAccountRefreshContextChangedError' });
      expect((await CloudAccountRepo.getAccount(initial.id))?.token).toEqual(replacement);
    },
  );
  it.each(['deleted', 'grant', 'access', 'proxy', 'created'] as const)(
    'rejects every guarded refresh field write after account context is %s',
    async (change) => {
      const initial = account();
      await CloudAccountRepo.addAccount(initial);
      const writeback = new CloudAccountRefreshWriteback(initial);
      if (change === 'deleted') {
        await CloudAccountRepo.removeAccount(initial.id);
      } else {
        const replacement = structuredClone(initial);
        if (change === 'grant') {
          replacement.token.refresh_token = 'replacement-grant';
        }
        if (change === 'access') {
          replacement.token.access_token = 'replacement-access';
        }
        if (change === 'proxy') {
          replacement.proxy_url = 'http://127.0.0.1:18080';
        }
        if (change === 'created') {
          replacement.created_at++;
        }
        await CloudAccountRepo.addAccount(replacement);
      }
      const before = await CloudAccountRepo.getAccount(initial.id);
      await expect(
        CloudAccountRepo.updateToken(initial.id, initial.token, writeback.guard),
      ).rejects.toMatchObject({ name: 'CloudAccountRefreshContextChangedError' });
      await expect(
        CloudAccountRepo.updateQuota(initial.id, { models: {} }, writeback.guard),
      ).rejects.toMatchObject({ name: 'CloudAccountRefreshContextChangedError' });
      await expect(
        CloudAccountRepo.updateHealth(initial.id, undefined, writeback.guard),
      ).rejects.toMatchObject({ name: 'CloudAccountRefreshContextChangedError' });
      await expect(
        CloudAccountRepo.setAccountStatus(initial.id, 'active', null, writeback.guard),
      ).rejects.toMatchObject({ name: 'CloudAccountRefreshContextChangedError' });
      expect(() => CloudAccountRepo.updateLastUsed(initial.id, writeback.guard)).toThrow(
        expect.objectContaining({ name: 'CloudAccountRefreshContextChangedError' }),
      );
      expect(await CloudAccountRepo.getAccount(initial.id)).toEqual(before);
    },
  );

  it('advances its own token context and protects a later replacement inside the write transaction', async () => {
    const initial = account();
    await CloudAccountRepo.addAccount(initial);
    const writeback = new CloudAccountRefreshWriteback(initial);
    await writeback.updateToken({
      ...initial.token,
      access_token: 'next-access',
      refresh_token: 'next-grant',
    });
    await CloudAccountRepo.updateQuota(
      initial.id,
      { models: { gemini: { percentage: 75, resetTime: '' } } },
      writeback.guard,
    );
    const replacement = structuredClone(initial);
    replacement.token.refresh_token = 'last-grant';
    await CloudAccountRepo.addAccount(replacement);
    await expect(
      CloudAccountRepo.setAccountStatus(initial.id, 'expired', 'late failure', writeback.guard),
    ).rejects.toMatchObject({ name: 'CloudAccountRefreshContextChangedError' });
    expect((await CloudAccountRepo.getAccount(initial.id))?.token.refresh_token).toBe('last-grant');
    expect((await CloudAccountRepo.getAccount(initial.id))?.status).toBe('active');
  });

  it('reopens add, token update and batch import without a master key', async () => {
    vi.spyOn(security, 'initializeMasterKey').mockRejectedValue(
      new Error('Plaintext accounts must not load a master key'),
    );
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    await CloudAccountRepo.updateToken(first.id, { ...first.token, access_token: 'access-two' });
    const second = { ...account(), id: 'account-two', email: 'other@example.com' };
    await upsertCloudAccountsAtomically([second]);

    const database = new Database(path.join(state.directory, 'cloud_accounts.db'), {
      readonly: true,
    });
    try {
      const rows = database
        .prepare('SELECT id, token_json, quota_json, health_json FROM accounts ORDER BY id')
        .all() as Array<{
        id: string;
        token_json: string;
        quota_json: string;
        health_json: string;
      }>;
      expect(rows).toEqual([
        {
          id: 'account-one',
          token_json: JSON.stringify({ ...first.token, access_token: 'access-two' }),
          quota_json: JSON.stringify(first.quota),
          health_json: JSON.stringify(first.health),
        },
        {
          id: 'account-two',
          token_json: JSON.stringify(second.token),
          quota_json: JSON.stringify(second.quota),
          health_json: JSON.stringify(second.health),
        },
      ]);
    } finally {
      database.close();
    }

    expect((await CloudAccountRepo.getAccounts()).map((stored) => stored.id)).toEqual([
      'account-one',
      'account-two',
    ]);
    expect((await CloudAccountRepo.getAccount(first.id))?.token.access_token).toBe('access-two');
  });

  it('backs up old ciphertext and converts it before normal account reads', async () => {
    const first = account();
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(first);
    const dbPath = path.join(state.directory, 'cloud_accounts.db');
    const key = Buffer.alloc(32, 7);
    const encryptedToken = encryptWithKey(key, JSON.stringify(first.token)).slice(
      ENCRYPTED_PAYLOAD_VERSION_PREFIX.length,
    );
    const encryptedQuota = encryptWithKey(key, JSON.stringify(first.quota));
    const encryptedHealth = encryptWithKey(key, JSON.stringify(first.health));
    const database = new Database(dbPath);
    try {
      database
        .prepare('UPDATE accounts SET token_json = ?, quota_json = ?, health_json = ? WHERE id = ?')
        .run(encryptedToken, encryptedQuota, encryptedHealth, first.id);
    } finally {
      database.close();
    }

    vi.spyOn(security, 'initializeMasterKey').mockResolvedValue({
      state: 'secure',
      masterKeySource: 'keytar',
    });
    vi.spyOn(security, 'decryptWithMigration').mockImplementation(async (value) => {
      const payload = parseEncryptedPayload(value);
      if (!payload) {
        throw new Error('Invalid test payload');
      }
      return { value: decryptParsedPayloadWithKey(key, payload) };
    });

    await CloudAccountRepo.init();

    const backupName = fs
      .readdirSync(state.directory)
      .find((name) => name.startsWith('cloud_accounts.db.account-migration-'));
    if (!backupName) {
      throw new Error('Encrypted account backup was not created');
    }
    const backup = new Database(path.join(state.directory, backupName, 'encrypted.db'), {
      readonly: true,
    });
    const current = new Database(dbPath, { readonly: true });
    try {
      expect(
        backup
          .prepare('SELECT token_json, quota_json, health_json FROM accounts WHERE id = ?')
          .get(first.id),
      ).toEqual({
        token_json: encryptedToken,
        quota_json: encryptedQuota,
        health_json: encryptedHealth,
      });
      expect(
        current
          .prepare('SELECT token_json, quota_json, health_json FROM accounts WHERE id = ?')
          .get(first.id),
      ).toEqual({
        token_json: JSON.stringify(first.token),
        quota_json: JSON.stringify(first.quota),
        health_json: JSON.stringify(first.health),
      });
    } finally {
      backup.close();
      current.close();
    }
    vi.restoreAllMocks();
    await CloudAccountRepo.init();
    expect(
      fs
        .readdirSync(state.directory)
        .filter(
          (name) =>
            name.startsWith('cloud_accounts.db.account-migration-') &&
            !name.endsWith('-shm') &&
            !name.endsWith('-wal'),
        ),
    ).toEqual([backupName]);
    expect((await CloudAccountRepo.getAccount(first.id))?.token).toEqual(first.token);
  });
});

describe('cloud-account active references', () => {
  it('commits all switch markers together without modifying credentials or unrelated targets', async () => {
    const selected = { ...account(), status: 'expired' as const, status_reason: 'old failure' };
    const other = { ...account(), id: 'account-two', is_active: true };
    await CloudAccountRepo.addAccount(selected);
    await CloudAccountRepo.addAccount(other);
    CloudAccountSettingsStore.setActiveForTarget('classic', other.id);
    CloudAccountSettingsStore.setActiveForTarget('agy', other.id);
    const storedSelected = await CloudAccountRepo.getAccount(selected.id);

    CloudAccountRepo.finalizeSwitch(selected.id, 'agy', captureTokenWriteGuard(selected));

    expect(await CloudAccountRepo.getAccount(selected.id)).toEqual({
      ...storedSelected,
      is_active: true,
      status: 'active',
      status_reason: undefined,
      last_used: expect.any(Number),
    });
    expect((await CloudAccountRepo.getAccount(selected.id))?.last_used).toBeGreaterThan(
      selected.last_used,
    );
    expect((await CloudAccountRepo.getAccount(other.id))?.is_active).toBe(false);
    expect(CloudAccountSettingsStore.getActiveAccountIdForTarget('agy')).toBe(selected.id);
    expect(CloudAccountSettingsStore.getActiveAccountIdForTarget('classic')).toBe(other.id);
  });

  it.each(['deleted', 'replaced'] as const)(
    'does not clear the active account or setting when switch finalization is %s',
    async (change) => {
      const selected = account();
      const other = { ...account(), id: 'account-two', is_active: true };
      await CloudAccountRepo.addAccount(selected);
      await CloudAccountRepo.addAccount(other);
      CloudAccountSettingsStore.setActiveForTarget('agy', other.id);
      const guard = captureTokenWriteGuard(selected);
      if (change === 'deleted') {
        await CloudAccountRepo.removeAccount(selected.id);
      } else {
        await CloudAccountRepo.updateToken(selected.id, {
          ...selected.token,
          access_token: 'replacement',
        });
      }
      const before = await CloudAccountRepo.getAccounts();
      expect(() => CloudAccountRepo.finalizeSwitch(selected.id, 'agy', guard)).toThrow(
        expect.objectContaining({ name: 'CloudAccountRefreshContextChangedError' }),
      );
      expect(await CloudAccountRepo.getAccounts()).toEqual(before);
      expect(CloudAccountSettingsStore.getActiveAccountIdForTarget('agy')).toBe(other.id);
    },
  );

  it('rolls back every switch marker when the final active-target setting fails', async () => {
    const selected = { ...account(), status: 'expired' as const, status_reason: 'old failure' };
    const other = { ...account(), id: 'account-two', is_active: true };
    await CloudAccountRepo.addAccount(selected);
    await CloudAccountRepo.addAccount(other);
    CloudAccountSettingsStore.setActiveForTarget('agy', other.id);
    const before = await CloudAccountRepo.getAccounts();
    const database = new Database(path.join(state.directory, 'cloud_accounts.db'));
    try {
      database.exec(`
        CREATE TRIGGER reject_switch_setting BEFORE INSERT ON settings
        WHEN NEW.key = 'active_cloud_account.agy'
        BEGIN SELECT RAISE(ABORT, 'fixture switch finalization failure'); END;
      `);
    } finally {
      database.close();
    }
    expect(() =>
      CloudAccountRepo.finalizeSwitch(selected.id, 'agy', captureTokenWriteGuard(selected)),
    ).toThrow('fixture switch finalization failure');
    expect(await CloudAccountRepo.getAccounts()).toEqual(before);
    expect(CloudAccountSettingsStore.getActiveAccountIdForTarget('agy')).toBe(other.id);
  });

  function snapshot() {
    const database = new Database(path.join(state.directory, 'cloud_accounts.db'), {
      readonly: true,
    });
    try {
      return {
        accounts: database.prepare('SELECT id FROM accounts ORDER BY id').all(),
        settings: database.prepare('SELECT key, value FROM settings ORDER BY key').all(),
      };
    } finally {
      database.close();
    }
  }

  function preventReferenceCleanup() {
    const database = new Database(path.join(state.directory, 'cloud_accounts.db'));
    try {
      database.exec(`
        CREATE TRIGGER reject_active_cleanup BEFORE DELETE ON settings
        WHEN OLD.key = 'active_cloud_account.agy'
        BEGIN SELECT RAISE(ABORT, 'fixture cleanup failure'); END;
      `);
    } finally {
      database.close();
    }
  }

  it('deletes all references to the removed account while preserving other accounts and settings', async () => {
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(account());
    await CloudAccountRepo.addAccount({ ...account(), id: 'account-two' });
    CloudAccountSettingsStore.setActiveForTarget('classic', account().id);
    CloudAccountSettingsStore.setActiveForTarget('ide', 'account-two');
    CloudAccountSettingsStore.setActiveForTarget('agy', `  ${account().id}  `);
    CloudAccountSettingsStore.setSetting('unrelated-setting', account().id);

    await CloudAccountRepo.removeAccount(account().id);

    expect(snapshot()).toEqual({
      accounts: [{ id: 'account-two' }],
      settings: [
        { key: 'active_cloud_account.ide', value: JSON.stringify('account-two') },
        { key: 'unrelated-setting', value: JSON.stringify(account().id) },
      ],
    });
    expect(
      (['classic', 'ide', 'agy'] as const).map((target) =>
        CloudAccountSettingsStore.getActiveAccountIdForTarget(target),
      ),
    ).toEqual(['', 'account-two', '']);
  });

  it('cleans a reference to an already removed account and allows repeated deletion', async () => {
    await CloudAccountRepo.init();
    CloudAccountSettingsStore.setActiveForTarget('agy', 'already-removed');

    await CloudAccountRepo.removeAccount('already-removed');
    await CloudAccountRepo.removeAccount('already-removed');

    expect(snapshot()).toEqual({ accounts: [], settings: [] });
  });

  it('cleans historical missing references at startup without choosing or switching an account', async () => {
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(account());
    CloudAccountSettingsStore.setActiveForTarget('classic', 'old-classic');
    CloudAccountSettingsStore.setActiveForTarget('ide', account().id);
    CloudAccountSettingsStore.setActiveForTarget('agy', 'old-agy');
    CloudAccountSettingsStore.setSetting('active_cloud_account.custom', 'old-custom');

    await CloudAccountRepo.init();
    const firstStartup = snapshot();
    await CloudAccountRepo.init();

    expect(snapshot()).toEqual(firstStartup);
    expect(firstStartup).toEqual({
      accounts: [{ id: account().id }],
      settings: [
        { key: 'active_cloud_account.custom', value: JSON.stringify('old-custom') },
        { key: 'active_cloud_account.ide', value: JSON.stringify(account().id) },
      ],
    });
    expect((await CloudAccountRepo.getAccount(account().id))?.is_active).toBe(false);
  });

  it('rolls back account deletion if any active-reference cleanup fails', async () => {
    await CloudAccountRepo.init();
    await CloudAccountRepo.addAccount(account());
    CloudAccountSettingsStore.setActiveForTarget('classic', account().id);
    CloudAccountSettingsStore.setActiveForTarget('agy', account().id);
    preventReferenceCleanup();
    const before = snapshot();

    await expect(CloudAccountRepo.removeAccount(account().id)).rejects.toThrow(
      'fixture cleanup failure',
    );

    expect(snapshot()).toEqual(before);
  });

  it('rolls back all startup cleanup if a later reference cannot be removed', async () => {
    await CloudAccountRepo.init();
    CloudAccountSettingsStore.setActiveForTarget('classic', 'old-classic');
    CloudAccountSettingsStore.setActiveForTarget('agy', 'old-agy');
    preventReferenceCleanup();
    const before = snapshot();

    await expect(CloudAccountRepo.init()).rejects.toThrow('fixture cleanup failure');

    expect(snapshot()).toEqual(before);
  });
});
