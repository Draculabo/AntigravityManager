import { configureDesktopCloudMonitorEffects } from '@/modules/cloud-account/ipc/cloud-monitor-desktop-effects';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { z } from 'zod';
import { CloudMonitorService } from '@/modules/cloud-account/services/CloudMonitorService';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { CloudAccountSettingsStore } from '@/modules/cloud-account/persistence/cloud-account-settings-store';
import { WeeklyWarmupService } from '@/modules/cloud-account/services/WeeklyWarmupService';
import { GoogleAPIService } from '@/modules/cloud-account/services/GoogleAPIService';
import { AutoSwitchService } from '@/modules/cloud-account/services/AutoSwitchService';
import { AccountLeaseService } from '../../server/gateway/modules/account-lease/account-lease.service';
import { logger } from '../../shared/logging/logger';
import { getAntigravityStoragePaths } from '@/shared/platform/paths';
import { detectAgyCliExecutablePath } from '@/modules/antigravity-runtime/binary-patch/agyCliPathDetection';
import * as electronMock from 'electron';
import * as healthService from '@/modules/cloud-account/services/CloudAccountHealthService';
import { CloudAccountHealthSchema, type CloudAccount } from '@/modules/cloud-account/types';

function seedStoredRefreshAccounts(accounts: CloudAccount[]): void {
  vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue(accounts);
  vi.mocked(CloudAccountRepo.getAccount).mockImplementation(async (id) => {
    const account = accounts.find((candidate) => candidate.id === id);
    return account ? structuredClone(account) : undefined;
  });
  vi.mocked(CloudAccountRepo.assertCurrentAccount).mockImplementation((id, check) => {
    const account = accounts.find((candidate) => candidate.id === id);
    check(account ? structuredClone(account) : undefined);
  });
  vi.mocked(CloudAccountRepo.compareAndUpdateToken).mockImplementation(
    async (id, _expected, token, guard) => {
      const account = accounts.find((candidate) => candidate.id === id);
      guard?.(account ? structuredClone(account) : undefined);
      if (!account) {
        return false;
      }
      account.token = structuredClone(token);
      return true;
    },
  );
}

// Mock dependencies
vi.mock('@/modules/cloud-account/persistence/cloudHandler');
vi.mock('@/modules/cloud-account/persistence/cloud-account-settings-store');
vi.mock('@/modules/cloud-account/services/GoogleAPIService');
vi.mock('@/modules/cloud-account/services/AutoSwitchService');
vi.mock('@/server/main', () => ({
  replaceNestServerAccountLeaseToken: vi.fn(),
  updateNestServerAccountLeaseOAuthHealth: vi.fn(),
  evictNestServerAccountLeaseAccount: vi.fn(),
  quarantineNestServerAccountLeaseAccount: vi.fn(),
  getNestServerAccountMemoryQuarantineGeneration: vi.fn(() => 0),
  clearNestServerAccountMemoryQuarantine: vi.fn(() => true),
  reloadNestServerAccountLeaseCache: vi.fn(async () => {}),
}));
vi.mock('../../shared/logging/logger');
// Auto-switch target selection reads the real filesystem and config, so stub both to keep these
// tests independent of whether the host running them has Antigravity installed.
vi.mock('@/shared/platform/paths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/platform/paths')>()),
  getAntigravityStoragePaths: vi.fn(() => [process.cwd()]),
}));
vi.mock('@/modules/antigravity-runtime/binary-patch/agyCliPathDetection', () => ({
  detectAgyCliExecutablePath: vi.fn(() => null),
}));
vi.mock('@/modules/config/ipc/manager', () => ({
  ConfigManager: {
    getCachedConfig: vi.fn(() => ({ antigravity_cli_executable: null })),
    loadConfig: vi.fn(() => ({ antigravity_cli_executable: null })),
  },
}));

describe('CloudMonitorService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.mocked(GoogleAPIService.fetchAICredits).mockReset();
    vi.mocked(CloudAccountRepo.assertCurrentAccount).mockReset();
    vi.mocked(CloudAccountRepo.getAccount).mockReset();
    vi.mocked(CloudAccountRepo.getAccount).mockImplementation(async (id) => {
      const latest: CloudAccount[] | undefined = await vi
        .mocked(CloudAccountRepo.getAccounts)
        .mock.results.at(-1)?.value;
      return latest?.find((account) => account.id === id);
    });
    vi.mocked(getAntigravityStoragePaths).mockReturnValue([process.cwd()]);
    vi.mocked(detectAgyCliExecutablePath).mockReturnValue(null);
    vi.mocked(CloudAccountSettingsStore.getSetting).mockReset();
    vi.mocked(CloudAccountSettingsStore.getSetting).mockImplementation(
      (_key: string, defaultValue: unknown) => defaultValue,
    );
    CloudMonitorService.resetStateForTesting();
    configureDesktopCloudMonitorEffects();
    vi.mocked(CloudAccountSettingsStore.readSetting).mockImplementation((key) =>
      CloudAccountSettingsStore.getSetting(key, undefined, z.unknown()),
    );
  });

  afterEach(() => {
    CloudMonitorService.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('should start polling on start() and set up interval', async () => {
    vi.mocked(CloudAccountSettingsStore.getSetting).mockReturnValue(true as never);
    const pollSpy = vi.spyOn(CloudMonitorService, 'poll').mockResolvedValue(undefined);

    CloudMonitorService.start();

    // Should call initial poll
    expect(pollSpy).toHaveBeenCalledTimes(1);

    // Fast forward 5 minutes
    await vi.advanceTimersByTimeAsync(1000 * 60 * 5);
    expect(pollSpy).toHaveBeenCalledTimes(2);
  });

  it('keeps the five-minute interval active when weekly warmup is enabled alone', async () => {
    vi.mocked(CloudAccountSettingsStore.getSetting).mockImplementation(
      (key: string, defaultValue: unknown) => {
        if (key === 'auto_switch_enabled') {
          return false as never;
        }
        if (key === 'weekly_warmup_config') {
          return { enabled: true, groups: ['claude', 'gemini'] } as never;
        }
        return defaultValue as never;
      },
    );
    const pollSpy = vi.spyOn(CloudMonitorService, 'poll').mockResolvedValue(undefined);

    CloudMonitorService.start();
    await vi.advanceTimersByTimeAsync(1000 * 60 * 5);

    expect(pollSpy).toHaveBeenCalledTimes(2);
  });

  it('warms an eligible weekly bucket once and refreshes its quota afterward', async () => {
    vi.setSystemTime(new Date('2026-09-01T00:05:00Z'));
    const account = {
      id: 'weekly-account',
      provider: 'google',
      email: 'weekly@example.com',
      token: {
        access_token: 'weekly-token',
        refresh_token: 'weekly-refresh',
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        project_id: 'weekly-project',
      },
      status: 'active',
      quota: { models: {} },
    };
    const weeklyQuota = {
      models: { 'claude-sonnet-4-6': { percentage: 100, resetTime: '2026-09-01T00:00:00Z' } },
      quota_groups: [
        {
          display_name: 'Claude Models',
          model_ids: ['claude-sonnet-4-6'],
          buckets: [
            {
              bucket_id: 'claude-weekly',
              window: 'weekly',
              remaining_fraction: 1,
              reset_time: '2026-09-01T00:00:00Z',
            },
          ],
        },
      ],
    };
    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([account] as never);
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue(weeklyQuota as never);
    vi.mocked(CloudAccountSettingsStore.getSetting).mockImplementation(
      (key: string, defaultValue: unknown) => {
        if (key === 'weekly_warmup_config') {
          return { enabled: true, groups: ['claude'] } as never;
        }
        return defaultValue as never;
      },
    );
    const warmup = vi.fn().mockResolvedValue(undefined);
    CloudMonitorService.configureWeeklyWarmupExecutor({ warmup });

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    await CloudMonitorService.drainWeeklyWarmups();
    expect(warmup).toHaveBeenCalledExactlyOnceWith({
      accessToken: 'weekly-token',
      model: 'claude-sonnet-4-6',
      availableModels: ['claude-sonnet-4-6'],
      projectId: 'weekly-project',
      upstreamProxyUrl: undefined,
      signal: expect.any(AbortSignal),
    });
    expect(GoogleAPIService.fetchQuota).toHaveBeenCalledTimes(2);
    expect(CloudAccountRepo.updateQuota).toHaveBeenCalledTimes(2);
    expect(CloudAccountSettingsStore.setSetting).toHaveBeenCalledWith(
      'weekly_warmup_history',
      expect.objectContaining({ version: 1 }),
    );
  });

  it.each(['refresh fails', 'stopped during refresh'])(
    'does not schedule warmup when %s',
    async (scenario) => {
      const account = {
        id: 'freshness-account',
        provider: 'google',
        email: 'fixture@example.com',
        token: { access_token: 'fixture', expiry_timestamp: Date.now() / 1000 + 3600 },
        quota: { models: {} },
      };
      vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([account] as never);
      vi.mocked(CloudAccountSettingsStore.readSetting).mockImplementation((key) =>
        key === 'weekly_warmup_config' ? { enabled: true, groups: ['gemini'] } : undefined,
      );
      vi.mocked(GoogleAPIService.fetchQuota).mockImplementation(async () => {
        if (scenario === 'refresh fails') {
          throw new Error('quota unavailable');
        }
        CloudMonitorService.stop();
        return { models: {} };
      });
      const run = vi.spyOn(WeeklyWarmupService, 'run').mockResolvedValue([]);
      CloudMonitorService.configureWeeklyWarmupExecutor({ warmup: vi.fn() });
      const poll = CloudMonitorService.poll();
      await vi.advanceTimersByTimeAsync(1000);
      await poll;
      if (scenario === 'refresh fails') {
        expect(run).toHaveBeenCalledExactlyOnceWith([], expect.anything());
      } else {
        expect(run).not.toHaveBeenCalled();
      }
    },
  );

  const batchSize = process.env.AGM_MONITOR_STRESS === '1' ? 128 : 3;
  it(
    'coalesces concurrent large polls into one serial pass and one presentation update',
    async () => {
      // The monitor deliberately waits one real second for each account.
      vi.useRealTimers();
      const accounts: CloudAccount[] = Array.from({ length: batchSize }, (_, index) => ({
        id: 'batch-' + index,
        email: 'batch-' + index + '@example.com',
        provider: 'google',
        created_at: 1,
        last_used: 1,
        status: 'active',
        token: {
          access_token: 'fixture-' + index,
          refresh_token: 'fixture-refresh-' + index,
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
          expires_in: 3600,
          token_type: 'Bearer',
        },
      }));
      seedStoredRefreshAccounts(accounts);
      const onQuotaUpdated = vi.fn();
      CloudMonitorService.configureEffects({ onQuotaUpdated });
      let active = 0;
      let peak = 0;
      for (let index = 0; index < accounts.length; index++) {
        vi.mocked(GoogleAPIService.fetchQuota).mockImplementationOnce(async () => {
          active++;
          peak = Math.max(peak, active);
          await Promise.resolve();
          active--;
          return { models: {} };
        });
      }
      await Promise.all(Array.from({ length: 8 }, () => CloudMonitorService.poll()));
      expect(peak).toBe(1);
      expect(vi.mocked(GoogleAPIService.fetchQuota).mock.calls.map((call) => call[0])).toEqual(
        accounts.map((account) => account.token.access_token),
      );
      expect(CloudAccountRepo.updateQuota).toHaveBeenCalledTimes(accounts.length);
      expect(onQuotaUpdated).toHaveBeenCalledExactlyOnceWith(accounts);
    },
    batchSize * 1200 + 5000,
  );

  it('should poll accounts correctly', async () => {
    const mockAccounts = [
      {
        id: 'acc1',
        email: 'test@example.com',
        token: { access_token: 'valid_token', expiry_timestamp: Date.now() / 1000 + 3600 },
      },
    ];

    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue(mockAccounts as never);
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue({ models: {} } as never);

    // Start poll but don't await immediately, as it pauses
    const pollPromise = CloudMonitorService.poll();

    // Advance time to pass the 1s sleep
    await vi.advanceTimersByTimeAsync(1000);

    // Now await
    await pollPromise;

    expect(CloudAccountRepo.getAccounts).toHaveBeenCalled();
    expect(GoogleAPIService.fetchQuota).toHaveBeenCalledWith(
      'valid_token',
      undefined,
      undefined,
      undefined,
      undefined,
    );
    expect(CloudAccountRepo.updateQuota).toHaveBeenCalledWith(
      'acc1',
      expect.anything(),
      expect.any(Function),
    );
    expect(CloudAccountRepo.updateLastUsed).not.toHaveBeenCalled();
    expect(AutoSwitchService.checkAndSwitchIfNeeded).toHaveBeenCalled();
  });

  it('evicts an already loaded lease after monitoring detects a ToS violation', async () => {
    const account = {
      id: 'monitor-tos',
      provider: 'google',
      email: 'test@example.com',
      created_at: 1,
      last_used: 1,
      token: {
        access_token: 'token',
        refresh_token: 'refresh',
        expires_in: 3600,
        token_type: 'Bearer',
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        project_id: 'project',
      },
    } as const;
    let stored = structuredClone(account) as import('@/modules/cloud-account/types').CloudAccount;
    const lease = new AccountLeaseService(
      {
        getAccounts: vi.fn(async () => [structuredClone(stored)]),
        getAccount: vi.fn(async () => structuredClone(stored)),
        updateToken: vi.fn(),
        compareAndUpdateToken: vi.fn().mockResolvedValue(true),
        updateQuota: vi.fn(),
        mutateHealth: vi.fn(),
      },
      {
        fetchQuota: vi.fn(),
        refreshAccessToken: vi.fn(),
        fetchProjectId: vi.fn(),
        normalizeRefreshedOAuthClientKey: vi.fn(),
      },
    );
    await lease.loadAccounts();
    expect((await lease.getNextToken({ targetAccountId: account.id }))?.id).toBe(account.id);
    vi.mocked(CloudAccountRepo.getAccounts).mockImplementation(async () => [
      structuredClone(stored),
    ]);
    vi.mocked(CloudAccountRepo.getAccount).mockImplementation(async () => structuredClone(stored));
    vi.mocked(CloudAccountRepo.updateHealth).mockImplementation(async (_id, health) => {
      stored.health = health;
    });
    vi.mocked(GoogleAPIService.fetchQuota).mockRejectedValue(new Error('FORBIDDEN: TOS_VIOLATION'));
    vi.spyOn(healthService, 'quarantineAccountInActiveLeaseCache').mockImplementation(
      async (id) => {
        lease.quarantineAccountInMemory(id);
      },
    );
    const evict = vi
      .spyOn(healthService, 'evictAccountFromActiveLeaseCache')
      .mockImplementation(async (id) => {
        lease.evictAccount(id);
      });
    const poll = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(4000);
    await poll;
    expect(evict).toHaveBeenCalledWith(
      account.id,
      expect.objectContaining({ email: account.email }),
    );
    expect(stored.health?.service_disabled?.reason).toBe('TOS_VIOLATION');
    expect(await lease.getNextToken({ targetAccountId: account.id })).toBeNull();
  });

  it('persists bounded health for a long monitor ToS response', async () => {
    const stored: CloudAccount = {
      id: 'monitor-long',
      provider: 'google',
      email: 'test@example.com',
      created_at: 1,
      last_used: 1,
      token: {
        access_token: 'token',
        refresh_token: 'refresh',
        expires_in: 3600,
        token_type: 'Bearer',
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
      },
    };
    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([structuredClone(stored)]);
    vi.mocked(CloudAccountRepo.getAccount).mockImplementation(async () => structuredClone(stored));
    vi.mocked(CloudAccountRepo.updateHealth).mockImplementation(async (_id, health) => {
      stored.health = CloudAccountHealthSchema.parse(health);
    });
    vi.mocked(GoogleAPIService.fetchQuota).mockRejectedValue(
      new Error(`FORBIDDEN: TOS_VIOLATION ${'x'.repeat(2000)}`),
    );
    vi.spyOn(healthService, 'quarantineAccountInActiveLeaseCache').mockResolvedValue();
    vi.spyOn(healthService, 'evictAccountFromActiveLeaseCache').mockResolvedValue();
    const poll = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(4000);
    await poll;
    expect(stored.health?.service_disabled?.reason).toBe('TOS_VIOLATION');
    expect(stored.health?.service_disabled?.message?.length).toBe(1000);
  });

  it('quarantines the loaded account if monitor status persistence fails', async () => {
    const account = {
      id: 'monitor-fail',
      provider: 'google',
      email: 'test@example.com',
      created_at: 1,
      last_used: 1,
      token: {
        access_token: 'token',
        refresh_token: 'refresh',
        expires_in: 3600,
        token_type: 'Bearer',
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        project_id: 'project',
      },
    } as const;
    const lease = new AccountLeaseService(
      {
        getAccounts: vi.fn(async () => [account]),
        getAccount: vi.fn(async () => account),
        updateToken: vi.fn(),
        compareAndUpdateToken: vi.fn().mockResolvedValue(true),
        updateQuota: vi.fn(),
        mutateHealth: vi.fn(),
      },
      {
        fetchQuota: vi.fn(),
        refreshAccessToken: vi.fn(),
        fetchProjectId: vi.fn(),
        normalizeRefreshedOAuthClientKey: vi.fn(),
      },
    );
    await lease.loadAccounts();
    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([account]);
    vi.mocked(CloudAccountRepo.setAccountStatus).mockRejectedValueOnce(new Error('write failed'));
    vi.mocked(GoogleAPIService.fetchQuota).mockRejectedValue(new Error('FORBIDDEN: TOS_VIOLATION'));
    vi.spyOn(healthService, 'quarantineAccountInActiveLeaseCache').mockImplementation(
      async (id) => {
        lease.quarantineAccountInMemory(id);
      },
    );
    const poll = CloudMonitorService.poll();
    const result = expect(poll).rejects.toThrow('write failed');
    await vi.advanceTimersByTimeAsync(4000);
    await result;
    expect(await lease.getNextToken({ targetAccountId: account.id })).toBeNull();
  });

  it('skips auto-switch for targets whose storage.json is absent', async () => {
    vi.mocked(getAntigravityStoragePaths).mockReturnValue([]);
    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([
      {
        id: 'acc1',
        email: 'test@example.com',
        token: { access_token: 'valid_token', expiry_timestamp: Date.now() / 1000 + 3600 },
      },
    ] as never);
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue({ models: {} } as never);

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    // Quota still refreshes; only the switch attempt is skipped.
    expect(CloudAccountRepo.updateQuota).toHaveBeenCalledWith(
      'acc1',
      expect.anything(),
      expect.any(Function),
    );
    expect(AutoSwitchService.checkAndSwitchIfNeeded).not.toHaveBeenCalled();
  });

  it('includes the agy CLI target when its executable is detected', async () => {
    vi.mocked(getAntigravityStoragePaths).mockReturnValue([]);
    vi.mocked(detectAgyCliExecutablePath).mockReturnValue('/Users/x/.local/bin/agy');
    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([
      {
        id: 'acc1',
        email: 'test@example.com',
        token: { access_token: 'valid_token', expiry_timestamp: Date.now() / 1000 + 3600 },
      },
    ] as never);
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue({ models: {} } as never);

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    // Only agy resolves (no desktop storage.json), so it must be the target passed to the switch.
    expect(AutoSwitchService.checkAndSwitchIfNeeded).toHaveBeenCalledWith('agy');
  });

  it('keeps polled quota when an auto-switch target fails to switch', async () => {
    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([
      {
        id: 'acc1',
        email: 'test@example.com',
        token: { access_token: 'valid_token', expiry_timestamp: Date.now() / 1000 + 3600 },
      },
    ] as never);
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue({ models: {} } as never);
    vi.mocked(AutoSwitchService.checkAndSwitchIfNeeded).mockRejectedValue(
      new Error('storage_json_not_found'),
    );

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);

    // A failing switch must not reject the poll, which the caller reports as a total failure.
    await expect(pollPromise).resolves.toBeUndefined();
    expect(CloudAccountRepo.updateQuota).toHaveBeenCalledWith(
      'acc1',
      expect.anything(),
      expect.any(Function),
    );
  });

  it('should refresh token if expired during poll', async () => {
    const mockAccounts: CloudAccount[] = [
      {
        id: 'acc1',
        provider: 'google',
        created_at: 1,
        last_used: 1,
        email: 'expired@example.com',
        token: {
          access_token: 'old_token',
          refresh_token: 'ref_token',
          expires_in: 3600,
          token_type: 'Bearer',
          expiry_timestamp: Math.floor(Date.now() / 1000) - 100, // Expired
        },
      },
    ];

    seedStoredRefreshAccounts(mockAccounts);
    vi.mocked(GoogleAPIService.refreshAccessToken).mockResolvedValue({
      access_token: 'new_token',
      refresh_token: 'new_ref_token',
      id_token: 'new_id_token',
      expires_in: 3600,
      token_type: 'Bearer',
    });
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue({ models: {} } as never);

    // Same async pattern
    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    expect(GoogleAPIService.refreshAccessToken).toHaveBeenCalledWith(
      'ref_token',
      undefined,
      undefined,
    );
    expect(CloudAccountRepo.compareAndUpdateToken).toHaveBeenCalledWith(
      'acc1',
      expect.objectContaining({ access_token: 'old_token' }),
      expect.objectContaining({
        access_token: 'new_token',
        refresh_token: 'new_ref_token',
        id_token: 'new_id_token',
      }),
      expect.any(Function),
      true,
    );
    expect(GoogleAPIService.fetchQuota).toHaveBeenCalledWith(
      'new_token',
      undefined,
      undefined,
      undefined,
      undefined,
    );
  });

  it('should recover from 401 Unauthorized during quota fetch by refreshing token and retrying', async () => {
    const mockAccounts: CloudAccount[] = [
      {
        id: 'acc-401',
        provider: 'google',
        created_at: 1,
        last_used: 1,
        email: 'unauthorized@example.com',
        token: {
          access_token: 'stale_token',
          project_id: 'paygo-monitor',
          refresh_token: 'valid_refresh_token',
          expires_in: 3600,
          token_type: 'Bearer',
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600, // Token looks valid locally
        },
      },
    ];

    seedStoredRefreshAccounts(mockAccounts);
    vi.mocked(GoogleAPIService.fetchQuota)
      .mockRejectedValueOnce(new Error('UNAUTHORIZED'))
      .mockResolvedValueOnce({
        models: { 'models/gemini-pro': { percentage: 80, resetTime: '2026-08-27T00:00:00Z' } },
      } as never);

    vi.mocked(GoogleAPIService.refreshAccessToken).mockResolvedValue({
      access_token: 'refreshed_access_token',
      refresh_token: 'valid_refresh_token',
      id_token: 'refreshed_id_token',
      expires_in: 3600,
      token_type: 'Bearer',
    });

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    expect(GoogleAPIService.refreshAccessToken).toHaveBeenCalledWith(
      'valid_refresh_token',
      undefined,
      undefined,
    );
    expect(CloudAccountRepo.compareAndUpdateToken).toHaveBeenCalledWith(
      'acc-401',
      expect.objectContaining({ access_token: 'stale_token' }),
      expect.objectContaining({
        access_token: 'refreshed_access_token',
      }),
      expect.any(Function),
      true,
    );
    expect(GoogleAPIService.fetchQuota).toHaveBeenNthCalledWith(
      1,
      'stale_token',
      undefined,
      undefined,
      undefined,
      'paygo-monitor',
    );
    expect(GoogleAPIService.fetchQuota).toHaveBeenNthCalledWith(
      2,
      'refreshed_access_token',
      undefined,
      undefined,
      undefined,
      'paygo-monitor',
    );
    expect(CloudAccountRepo.updateQuota).toHaveBeenCalledWith(
      'acc-401',
      expect.anything(),
      expect.any(Function),
    );
    expect(CloudAccountRepo.setAccountStatus).toHaveBeenCalledWith(
      'acc-401',
      'active',
      null,
      expect.any(Function),
    );
  });

  it('should recover from 401 Unauthorized during AI credits fetch', async () => {
    const mockAccounts: CloudAccount[] = [
      {
        id: 'credits-401',
        provider: 'google',
        created_at: 1,
        last_used: 1,
        email: 'credits-unauthorized@example.com',
        token: {
          access_token: 'stale_token',
          refresh_token: 'valid_refresh_token',
          expires_in: 3600,
          token_type: 'Bearer',
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        },
      },
    ];

    seedStoredRefreshAccounts(mockAccounts);
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue({ models: {} } as never);
    vi.mocked(GoogleAPIService.fetchAICredits)
      .mockRejectedValueOnce(new Error('UNAUTHORIZED'))
      .mockResolvedValueOnce({ credits: 1234, expiryDate: '2026-09-01T00:00:00Z' });
    vi.mocked(GoogleAPIService.refreshAccessToken).mockResolvedValue({
      access_token: 'refreshed_access_token',
      refresh_token: 'valid_refresh_token',
      id_token: 'refreshed_id_token',
      expires_in: 3600,
      token_type: 'Bearer',
    });

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    expect(CloudAccountRepo.compareAndUpdateToken).toHaveBeenCalledWith(
      'credits-401',
      expect.objectContaining({ access_token: 'stale_token' }),
      expect.objectContaining({ access_token: 'refreshed_access_token' }),
      expect.any(Function),
      true,
    );
    expect(GoogleAPIService.fetchAICredits).toHaveBeenNthCalledWith(1, 'stale_token', undefined);
    expect(GoogleAPIService.fetchAICredits).toHaveBeenNthCalledWith(
      2,
      'refreshed_access_token',
      undefined,
    );
    expect(CloudAccountRepo.updateQuota).toHaveBeenCalledWith(
      'credits-401',
      expect.objectContaining({
        ai_credits: { credits: 1234, expiryDate: '2026-09-01T00:00:00Z' },
      }),
      expect.any(Function),
    );
  });

  it('does not use a refreshed token if the account changed during monitor refresh', async () => {
    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([
      {
        id: 'conflict',
        email: 'conflict@example.com',
        token: { access_token: 'old', refresh_token: 'refresh', expiry_timestamp: 1 },
      },
    ] as never);
    vi.mocked(GoogleAPIService.refreshAccessToken).mockResolvedValue({
      access_token: 'new',
      refresh_token: 'rotated',
      expires_in: 3600,
      token_type: 'Bearer',
    });
    vi.mocked(CloudAccountRepo.compareAndUpdateToken).mockResolvedValueOnce(false);
    await CloudMonitorService.poll();
    expect(GoogleAPIService.fetchQuota).not.toHaveBeenCalled();
    expect(CloudAccountRepo.updateQuota).not.toHaveBeenCalled();
    expect(CloudAccountRepo.setAccountStatus).not.toHaveBeenCalled();
  });

  it.each(['quota', 'credits'] as const)(
    'does not publish stale quota after a refresh conflict during %s retry',
    async (source) => {
      vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([
        {
          id: 'conflict-401',
          email: 'conflict@example.com',
          token: {
            access_token: 'old',
            refresh_token: 'refresh',
            expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
          },
        },
      ] as never);
      if (source === 'quota') {
        vi.mocked(GoogleAPIService.fetchQuota).mockRejectedValueOnce(new Error('UNAUTHORIZED'));
      } else {
        vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValueOnce({ models: {} } as never);
        vi.mocked(GoogleAPIService.fetchAICredits).mockRejectedValueOnce(new Error('UNAUTHORIZED'));
      }
      vi.mocked(GoogleAPIService.refreshAccessToken).mockResolvedValueOnce({
        access_token: 'new',
        refresh_token: 'rotated',
        expires_in: 3600,
        token_type: 'Bearer',
      });
      vi.mocked(CloudAccountRepo.compareAndUpdateToken).mockResolvedValueOnce(false);
      await CloudMonitorService.poll();
      expect(GoogleAPIService.fetchQuota).toHaveBeenCalledTimes(1);
      expect(CloudAccountRepo.updateQuota).not.toHaveBeenCalled();
      expect(CloudAccountRepo.setAccountStatus).not.toHaveBeenCalled();
    },
    10_000,
  );

  it('should share in-flight poll promise for concurrent poll() calls', async () => {
    let resolveGetAccounts: (value: unknown) => void;
    const getAccountsPromise = new Promise((resolve) => {
      resolveGetAccounts = resolve;
    });
    vi.mocked(CloudAccountRepo.getAccounts).mockImplementation(() => getAccountsPromise as never);
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue({ models: {} } as never);

    const poll1 = CloudMonitorService.poll();
    const poll2 = CloudMonitorService.poll();

    resolveGetAccounts!([
      {
        id: 'acc1',
        email: 'concurrent@example.com',
        token: { access_token: 'tok', expiry_timestamp: Math.floor(Date.now() / 1000) + 3600 },
      },
    ]);

    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all([poll1, poll2]);

    expect(CloudAccountRepo.getAccounts).toHaveBeenCalledTimes(1);
  });

  describe('handleAppFocus (Smart Refresh)', () => {
    it('should trigger poll when focused after debounce time', async () => {
      const pollSpy = vi.spyOn(CloudMonitorService, 'poll').mockResolvedValue(undefined);

      CloudMonitorService.start();
      vi.setSystemTime(Date.now() + 20000);

      await CloudMonitorService.handleAppFocus();

      // Called once by start, once by focus
      expect(pollSpy).toHaveBeenCalledTimes(2);
    });

    it('should NOT trigger poll if debounced (focused too soon)', async () => {
      const pollSpy = vi.spyOn(CloudMonitorService, 'poll').mockResolvedValue(undefined);

      CloudMonitorService.start();

      vi.setSystemTime(Date.now() + 1000);

      await CloudMonitorService.handleAppFocus();

      // Called once by start, 0 by focus
      expect(pollSpy).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('debounce active'));
    });

    it('should NOT trigger poll if already polling (concurrency guard)', async () => {
      // Let's spy on poll to silence start's poll
      const pollSpy = vi.spyOn(CloudMonitorService, 'poll').mockResolvedValue(undefined);
      CloudMonitorService.start();
      pollSpy.mockRestore(); // Restore so we can test the real guard logic

      vi.setSystemTime(Date.now() + 20000);

      // 2. Mock getAccounts to delay
      let resolveGetAccounts: (value: unknown) => void;
      const getAccountsPromise = new Promise((resolve) => {
        resolveGetAccounts = resolve;
      });
      vi.mocked(CloudAccountRepo.getAccounts).mockImplementation(() => getAccountsPromise as never);

      // 3. Trigger first focus -> starts poll, hangs at getAccounts or sleep
      // Actually poll() calls getAccounts first thing.
      const p1 = CloudMonitorService.handleAppFocus();

      // Allow p1 to start execution and enter poll()
      // We invoke one run loop
      // But since everything is sync until first await, it should enter poll, set isPolling=true, call getAccounts, and await.

      // 4. Trigger second focus immediately
      const p2 = CloudMonitorService.handleAppFocus();

      // 5. Release the first poll
      resolveGetAccounts!([
        { id: '1', token: { access_token: 'tok', expiry_timestamp: 9999999999 } },
      ]);

      // Advance timer for the 1s sleep inside poll
      await vi.advanceTimersByTimeAsync(1000);

      await Promise.all([p1, p2]);

      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('polling is already in progress'),
      );
      // getAccounts should be called once (by the first unblocked poll)
      // The second one blocked by guard before calling poll
      expect(CloudAccountRepo.getAccounts).toHaveBeenCalledTimes(1);
    });

    it('should reset interval after successful focus poll', async () => {
      const clearIntervalSpy = vi.spyOn(global, 'clearInterval');
      const setIntervalSpy = vi.spyOn(global, 'setInterval');

      // Spy on poll to consume the start() call
      const pollSpy = vi.spyOn(CloudMonitorService, 'poll').mockResolvedValue(undefined);
      CloudMonitorService.start();
      pollSpy.mockRestore(); // Restore real poll

      vi.setSystemTime(Date.now() + 20000);

      // Needs to handle async poll
      vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue([]);

      const focusPromise = CloudMonitorService.handleAppFocus();
      await vi.advanceTimersByTimeAsync(1000); // For poll sleep
      await focusPromise;

      expect(clearIntervalSpy).toHaveBeenCalled();
      // 1 for start (initial), 1 for reset = 2
      expect(setIntervalSpy).toHaveBeenCalledTimes(2);
    });
  });
});

describe('CloudMonitorService AI credits alert', () => {
  let notificationShowSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    CloudMonitorService.resetStateForTesting();
    configureDesktopCloudMonitorEffects();

    // Spy on the Notification class exported from the electron mock (same binding used by CloudMonitorService)
    notificationShowSpy = vi.spyOn(
      (electronMock as { Notification: typeof electronMock.Notification }).Notification.prototype,
      'show',
    );
  });

  afterEach(() => {
    CloudMonitorService.stop();
    vi.useRealTimers();
    notificationShowSpy.mockRestore();
  });

  function makeAccount(id: string, email: string, credits?: number) {
    return {
      id,
      email,
      token: { access_token: 'tok', expiry_timestamp: 9999999999 },
      quota: credits !== undefined ? { ai_credits: { credits } } : undefined,
    };
  }

  function setupPoll(
    accounts: ReturnType<typeof makeAccount>[],
    alertEnabled: boolean,
    threshold: number,
  ) {
    vi.mocked(CloudAccountRepo.getAccounts).mockResolvedValue(accounts as never);
    vi.mocked(GoogleAPIService.fetchQuota).mockResolvedValue({ models: {} } as never);
    vi.mocked(GoogleAPIService.fetchAICredits).mockResolvedValue(null as never);
    vi.mocked(CloudAccountSettingsStore.getSetting).mockImplementation(
      (key: string, def: unknown) => {
        if (key === 'ai_credits_alert_enabled') return alertEnabled;
        if (key === 'ai_credits_alert_threshold') return threshold;
        if (key === 'quota_alert_enabled') return false;
        if (key === 'language') return 'en';
        return def;
      },
    );
  }

  it('fires a notification when credits are below threshold', async () => {
    setupPoll([makeAccount('acc1', 'user@example.com', 4000)], true, 5000);

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    expect(notificationShowSpy).toHaveBeenCalledTimes(1);
  });

  it('fires a notification when credits are exactly at threshold (boundary)', async () => {
    setupPoll([makeAccount('acc1', 'user@example.com', 5000)], true, 5000);

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    expect(notificationShowSpy).toHaveBeenCalledTimes(1);
  });

  it('does NOT fire when credits are above threshold', async () => {
    setupPoll([makeAccount('acc1', 'user@example.com', 6000)], true, 5000);

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    expect(notificationShowSpy).not.toHaveBeenCalled();
  });

  it('does NOT fire when alert is disabled', async () => {
    setupPoll([makeAccount('acc1', 'user@example.com', 1000)], false, 5000);

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    expect(notificationShowSpy).not.toHaveBeenCalled();
  });

  it('does NOT crash and does NOT fire when account has no ai_credits data', async () => {
    setupPoll([makeAccount('acc1', 'user@example.com', undefined)], true, 5000);

    const pollPromise = CloudMonitorService.poll();
    await vi.advanceTimersByTimeAsync(1000);
    await pollPromise;

    expect(notificationShowSpy).not.toHaveBeenCalled();
  });

  it('only fires for accounts with credits at or below threshold in multi-account scenario', async () => {
    setupPoll(
      [
        makeAccount('acc1', 'low@example.com', 3000),
        makeAccount('acc2', 'high@example.com', 8000),
        makeAccount('acc3', 'exact@example.com', 5000),
      ],
      true,
      5000,
    );

    const pollPromise = CloudMonitorService.poll();
    // node:timers/promises uses real timers here; the three jittered waits total at most 10.5s.
    await pollPromise;

    // acc1 (3000 <= 5000) and acc3 (5000 <= 5000) should fire; acc2 (8000 > 5000) should not
    expect(notificationShowSpy).toHaveBeenCalledTimes(2);
  }, 15_000);
});

describe('AccountLeaseService project-id hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('hydrates missing project_id and persists it', async () => {
    const account: CloudAccount = {
      id: 'acc-1',
      provider: 'google',
      email: 'user@example.com',
      token: {
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        token_type: 'Bearer',
        expires_in: 3600,
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
      },
      created_at: 1,
      last_used: 1,
    };

    seedStoredRefreshAccounts([account]);
    vi.mocked(GoogleAPIService.fetchProjectId).mockResolvedValue('resolved-project' as never);

    const service = new AccountLeaseService();
    const selectedToken = await service.getNextToken();
    await service.onModuleDestroy();

    expect(GoogleAPIService.fetchProjectId).toHaveBeenCalledWith('access-token');
    expect(CloudAccountRepo.compareAndUpdateToken).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({ access_token: 'access-token' }),
      expect.objectContaining({
        project_id: 'resolved-project',
      }),
      expect.any(Function),
      true,
    );
    expect(selectedToken?.token.project_id).toBe('resolved-project');
  });

  it('keeps existing valid project_id without extra fetch', async () => {
    const account: CloudAccount = {
      id: 'acc-2',
      provider: 'google',
      email: 'existing@example.com',
      token: {
        access_token: 'access-token-2',
        refresh_token: 'refresh-token-2',
        token_type: 'Bearer',
        expires_in: 3600,
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        project_id: 'existing-project',
      },
      created_at: 1,
      last_used: 1,
    };

    seedStoredRefreshAccounts([account]);
    vi.mocked(GoogleAPIService.fetchProjectId).mockResolvedValue('new-project' as never);

    const service = new AccountLeaseService();
    const selectedToken = await service.getNextToken();
    await service.onModuleDestroy();

    expect(GoogleAPIService.fetchProjectId).not.toHaveBeenCalled();
    expect(selectedToken?.token.project_id).toBe('existing-project');
  });

  it('uses fallback project_id when project_id cannot be resolved', async () => {
    const account: CloudAccount = {
      id: 'acc-3',
      provider: 'google',
      email: 'missing@example.com',
      token: {
        access_token: 'access-token-3',
        refresh_token: 'refresh-token-3',
        token_type: 'Bearer',
        expires_in: 3600,
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        project_id: 'cloud-code-123',
      },
      created_at: 1,
      last_used: 1,
    };

    seedStoredRefreshAccounts([account]);
    vi.mocked(GoogleAPIService.fetchProjectId).mockResolvedValue(null as never);

    const service = new AccountLeaseService();
    const selectedToken = await service.getNextToken();
    await service.onModuleDestroy();

    expect(GoogleAPIService.fetchProjectId).toHaveBeenCalledWith('access-token-3');
    expect(CloudAccountRepo.compareAndUpdateToken).not.toHaveBeenCalled();
    expect(selectedToken?.token.project_id).toBe('silver-orbit-5m7qc');
  });

  it('rehydrates malformed legacy resource-style project_id values', async () => {
    const account: CloudAccount = {
      id: 'acc-4',
      provider: 'google',
      email: 'legacy@example.com',
      token: {
        access_token: 'access-token-4',
        refresh_token: 'refresh-token-4',
        token_type: 'Bearer',
        expires_in: 3600,
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        project_id: 'projects/',
      },
      created_at: 1,
      last_used: 1,
    };

    seedStoredRefreshAccounts([account]);
    vi.mocked(GoogleAPIService.fetchProjectId).mockResolvedValue('resolved-project-4' as never);

    const service = new AccountLeaseService();
    const selectedToken = await service.getNextToken();
    await service.onModuleDestroy();

    expect(GoogleAPIService.fetchProjectId).toHaveBeenCalledWith('access-token-4');
    expect(CloudAccountRepo.compareAndUpdateToken).toHaveBeenCalledWith(
      'acc-4',
      expect.objectContaining({ access_token: 'access-token-4' }),
      expect.objectContaining({
        project_id: 'resolved-project-4',
      }),
      expect.any(Function),
      true,
    );
    expect(selectedToken?.token.project_id).toBe('resolved-project-4');
  });
});
