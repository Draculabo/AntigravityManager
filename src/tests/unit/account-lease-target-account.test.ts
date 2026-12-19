import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudAccountHealthSchema, type CloudAccount } from '@/modules/cloud-account/types';
import { classifyForbiddenUpstreamError } from '@/server/gateway/common/google-error-details';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';
import {
  LOCAL_ACCEPTANCE_ACCOUNT_ID_ENV,
  LOCAL_ACCEPTANCE_CA_CERT_PATH_ENV,
  LOCAL_ACCEPTANCE_MODE_ENV,
  LOCAL_ACCEPTANCE_PROXY_URL_ENV,
  stopLocalAcceptanceAfter429,
} from '@/server/gateway/common/local-acceptance-guard';
import type {
  AccountLeaseAccountStore,
  AccountLeaseUpstream,
} from '@/server/gateway/modules/account-lease/interfaces/account-lease-adapters';

const previous = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
const flashModel = 'gemini-3.8-flash-high';
const sonnetModel = 'claude-sonnet-4-6';
afterEach(() => {
  setServerConfig(previous);
  vi.unstubAllEnvs();
});

function fixture() {
  const now = Math.floor(Date.now() / 1000);
  const accounts: CloudAccount[] = [
    {
      id: 'acc-alpha',
      provider: 'google',
      email: 'alpha@example.com',
      created_at: 1,
      last_used: 1,
      token: {
        access_token: 'access-alpha',
        refresh_token: 'refresh-alpha',
        expires_in: 3600,
        expiry_timestamp: now + 3600,
        token_type: 'Bearer',
        project_id: 'proj-alpha',
      },
      quota: {
        models: {
          [flashModel]: { percentage: 100, resetTime: '' },
          [sonnetModel]: { percentage: 100, resetTime: '' },
        },
      },
    },
    {
      id: 'acc-beta',
      provider: 'google',
      email: 'beta@example.com',
      created_at: 1,
      last_used: 1,
      token: {
        access_token: 'access-beta',
        refresh_token: 'refresh-beta',
        expires_in: 3600,
        expiry_timestamp: now + 3600,
        token_type: 'Bearer',
        project_id: 'proj-beta',
      },
      quota: {
        models: {
          [flashModel]: { percentage: 50, resetTime: '' },
        },
      },
    },
  ];

  const store: AccountLeaseAccountStore = {
    getAccounts: vi.fn(async () => structuredClone(accounts)),
    getAccount: vi.fn(async (id) => structuredClone(accounts.find((a) => a.id === id))),
    updateToken: vi.fn(),
    compareAndUpdateToken: vi.fn().mockResolvedValue(true),
    updateQuota: vi.fn(),
    mutateHealth: vi.fn(),
  };

  const upstream: AccountLeaseUpstream = {
    fetchQuota: vi.fn(),
    refreshAccessToken: vi.fn(async () => ({
      access_token: 'refreshed',
      expires_in: 3600,
      token_type: 'Bearer',
    })),
    fetchProjectId: vi.fn(),
    normalizeRefreshedOAuthClientKey: vi.fn(),
  };

  const service = new AccountLeaseService(store, upstream);
  return { service, accounts, store, upstream };
}

describe('AccountLeaseService targetAccountId', () => {
  it('summarizes cached quotas within account and routing scope without upstream traffic', async () => {
    const { service, accounts, upstream } = fixture();
    const reset = '2030-05-01T02:00:00.000Z';
    accounts[0].quota!.models[flashModel].resetTime = reset;
    try {
      await service.loadAccounts();
      const sonnet = { id: sonnetModel, remaining_percent: 100, reset_time: null };
      const flash = { id: flashModel, remaining_percent: 100, reset_time: reset };
      expect(service.getQuotaSummary()).toEqual([sonnet, { ...flash, remaining_percent: 75 }]);
      expect(service.getQuotaSummary('acc-alpha')).toEqual([sonnet, flash]);
      expect(service.getQuotaSummary('acc-beta')).toEqual([
        { ...flash, remaining_percent: 50, reset_time: null },
      ]);
      expect(service.getQuotaSummary('missing')).toEqual([]);
      setServerConfig({
        ...previous,
        model_routing_rules: {
          accounts: [{ accountId: 'acc-alpha', mode: 'deny', patterns: ['gemini-*'] }],
          bindings: [],
        },
      });
      expect(service.getQuotaSummary('acc-alpha')).toEqual([sonnet]);
      expect(upstream.fetchQuota).not.toHaveBeenCalled();
      expect(upstream.refreshAccessToken).not.toHaveBeenCalled();
    } finally {
      await service.onModuleDestroy();
    }
  });

  it('intersects exclusive bindings with account access even for a target and a retry', async () => {
    const { service } = fixture();
    const rules = {
      accounts: [],
      bindings: [
        {
          pattern: 'gemini-*',
          policy: 'exclusive' as const,
          enabled: true,
          accountIds: ['acc-alpha'],
        },
      ],
    };
    try {
      await service.loadAccounts();
      setServerConfig({ ...previous, model_routing_rules: rules });
      expect((await service.getNextToken({ model: flashModel }))?.id).toBe('acc-alpha');
      expect(
        await service.getNextToken({ model: flashModel, excludeAccountIds: ['acc-alpha'] }),
      ).toBeNull();
      expect(
        await service.getNextToken({ model: flashModel, targetAccountId: 'acc-beta' }),
      ).toBeNull();
      setServerConfig({
        ...previous,
        model_routing_rules: {
          ...rules,
          accounts: [{ accountId: 'acc-alpha', mode: 'allow', patterns: ['claude-*'] }],
        },
      });
      expect(await service.getNextToken({ model: flashModel })).toBeNull();
      expect(await service.getRetryAccountPoolSize(flashModel)).toBe(0);
      expect((await service.getNextToken({ model: sonnetModel }))?.id).toBe('acc-alpha');
    } finally {
      await service.onModuleDestroy();
    }
  });

  it('prefers healthy bound accounts and falls back after exclusion', async () => {
    const { service } = fixture();
    try {
      await service.loadAccounts();
      setServerConfig({
        ...previous,
        preferred_account_id: 'acc-alpha',
        model_routing_rules: {
          accounts: [],
          bindings: [
            { pattern: 'gemini-*', policy: 'exclusive', accountIds: ['acc-alpha'], enabled: true },
            {
              pattern: 'gemini-3.?-flash-*',
              policy: 'priority',
              accountIds: ['acc-beta'],
              enabled: true,
            },
          ],
        },
      });
      expect((await service.getNextToken({ model: flashModel }))?.id).toBe('acc-beta');
      expect(
        (await service.getNextToken({ model: flashModel, excludeAccountIds: ['acc-beta'] }))?.id,
      ).toBe('acc-alpha');
    } finally {
      await service.onModuleDestroy();
    }
  });
  it('locks local acceptance to one account and fails closed after a 429', async () => {
    const { service, accounts, upstream } = fixture();
    const otherAccountId = '11111111-1111-4111-8111-111111111111';
    const targetAccountId = '22222222-2222-4222-8222-222222222222';
    accounts[0].id = otherAccountId;
    accounts[1].id = targetAccountId;
    vi.stubEnv(LOCAL_ACCEPTANCE_MODE_ENV, '1');
    vi.stubEnv(LOCAL_ACCEPTANCE_ACCOUNT_ID_ENV, targetAccountId);
    vi.stubEnv(LOCAL_ACCEPTANCE_PROXY_URL_ENV, 'http://127.0.0.1:9091');
    vi.stubEnv(LOCAL_ACCEPTANCE_CA_CERT_PATH_ENV, process.execPath);
    vi.stubEnv('NODE_EXTRA_CA_CERTS', process.execPath);

    try {
      await service.loadAccounts();
      const selected = await service.getNextToken({ model: flashModel });
      expect(selected?.id).toBe(targetAccountId);
      expect(upstream.fetchQuota).not.toHaveBeenCalled();
      await expect(
        service.getNextToken({ model: flashModel, targetAccountId: otherAccountId }),
      ).resolves.toBeNull();

      stopLocalAcceptanceAfter429();
      await expect(service.getNextToken({ model: flashModel })).resolves.toBeNull();
    } finally {
      await service.onModuleDestroy();
    }
  });

  it('does not resurrect an evicted account when an in-flight refresh completes', async () => {
    const { service, accounts, upstream } = fixture();
    accounts[0].token.expiry_timestamp = 1;
    await service.loadAccounts();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(upstream.refreshAccessToken).mockImplementation(async () => {
      entered();
      await resume;
      return { access_token: 'refreshed', expires_in: 3600, token_type: 'Bearer' };
    });
    const selection = service.getNextToken({ targetAccountId: 'acc-alpha' });
    await started;
    service.evictAccount('acc-alpha');
    release();
    expect(await selection).toBeNull();
    expect(await service.getNextToken({ targetAccountId: 'acc-alpha' })).toBeNull();
  });

  it('does not resurrect an evicted account when project discovery completes', async () => {
    const { service, accounts, upstream } = fixture();
    accounts[0].token.project_id = undefined;
    await service.loadAccounts();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(upstream.fetchProjectId).mockImplementation(async () => {
      entered();
      await resume;
      return 'discovered-project';
    });
    const selection = service.getNextToken({ targetAccountId: 'acc-alpha' });
    await started;
    service.evictAccount('acc-alpha');
    release();
    expect(await selection).toBeNull();
    expect(await service.getNextToken({ targetAccountId: 'acc-alpha' })).toBeNull();
  });

  it('never leases a cached account when every profile read fails', async () => {
    const { service, store } = fixture();
    await service.loadAccounts();
    vi.mocked(store.getAccount).mockRejectedValue(new Error('storage unavailable'));

    await expect(service.getNextToken()).resolves.toBeNull();
    expect(store.getAccount).toHaveBeenCalledTimes(1);
  });

  it('selects another account when the selected account disappears during fulfillment', async () => {
    const { service, accounts, store } = fixture();
    await service.loadAccounts();
    let missingId: string | undefined;
    vi.mocked(store.getAccount).mockImplementation(async (id) => {
      if (!missingId) {
        missingId = id;
        return undefined;
      }
      return structuredClone(accounts.find((account) => account.id === id));
    });
    const lease = await service.getNextToken();
    expect(lease).not.toBeNull();
    expect(lease?.id).not.toBe(missingId);
    expect(store.getAccount).toHaveBeenCalledTimes(2);
  });

  it('does not issue a lease quarantined while the device profile is being read', async () => {
    const { service, accounts, store } = fixture();
    await service.loadAccounts();
    let release!: () => void;
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(store.getAccount).mockImplementation(async () => {
      entered();
      await resume;
      return structuredClone(accounts[0]);
    });
    const selection = service.getNextToken({ targetAccountId: 'acc-alpha' });
    await waiting;
    service.quarantineAccountInMemory('acc-alpha');
    release();
    expect(await selection).toBeNull();
  });
  it('preserves the configured device profile when leasing an account', async () => {
    const { service, accounts } = fixture();
    accounts[0].device_profile = {
      machineId: 'configured-machine',
      macMachineId: 'mac',
      devDeviceId: 'device',
      sqmId: 'sqm',
    };
    await service.loadAccounts();
    expect((await service.getNextToken({ targetAccountId: 'acc-alpha' }))?.device_profile).toEqual(
      accounts[0].device_profile,
    );
  });

  it('uses an updated device binding without reloading the lease cache', async () => {
    const { service, accounts } = fixture();
    accounts[0].device_profile = {
      machineId: 'old-machine',
      macMachineId: 'mac',
      devDeviceId: 'device',
      sqmId: 'sqm',
    };
    await service.loadAccounts();
    expect(
      (await service.getNextToken({ targetAccountId: 'acc-alpha' }))?.device_profile?.machineId,
    ).toBe('old-machine');
    accounts[0].device_profile = { ...accounts[0].device_profile, machineId: 'new-machine' };
    expect(
      (await service.getNextToken({ targetAccountId: 'acc-alpha' }))?.device_profile?.machineId,
    ).toBe('new-machine');
  });
  it('persists a ToS classification with a bounded long appeal label', async () => {
    const { service, accounts, store } = fixture();
    vi.mocked(store.mutateHealth).mockImplementation(async (id, mutate) => {
      const account = accounts.find((item) => item.id === id)!;
      account.health = CloudAccountHealthSchema.parse(mutate(account.health));
      return account.health;
    });
    const result = classifyForbiddenUpstreamError({
      details: [
        {
          reason: 'TOS_VIOLATION',
          metadata: { appeal_url: 'https://forms.gle/test', appeal_url_link_text: 'x'.repeat(160) },
        },
      ],
    });
    await service.markServiceDisabled({
      accountId: 'acc-alpha',
      reason: result.reason!,
      appealUrl: result.appealUrl,
      appealLinkText: result.appealLinkText,
    });
    expect(accounts[0].health?.service_disabled?.appeal_url_link_text).toBe('x'.repeat(100));
  });
  it('does not clear a newer quarantine when a manual release completes late', async () => {
    const { service } = fixture();
    await service.loadAccounts();
    service.quarantineAccountInMemory('acc-alpha');
    const generation = service.getMemoryQuarantineGeneration('acc-alpha');
    service.quarantineAccountInMemory('acc-alpha');
    service.clearMemoryQuarantine('acc-alpha', generation);
    expect(await service.getNextToken({ targetAccountId: 'acc-alpha' })).toBeNull();
  });
  it('keeps the loaded account quarantined if persisting ToS health fails', async () => {
    const { service, store } = fixture();
    await service.loadAccounts();
    vi.mocked(store.mutateHealth).mockRejectedValueOnce(new Error('storage failed'));
    await expect(
      service.markServiceDisabled({ accountId: 'acc-alpha', reason: 'TOS_VIOLATION' }),
    ).rejects.toThrow('storage failed');
    expect(await service.getNextToken({ targetAccountId: 'acc-alpha' })).toBeNull();
    await service.reloadAllAccountsOrThrow();
    expect(await service.getNextToken({ targetAccountId: 'acc-alpha' })).toBeNull();
    expect((await service.getNextToken({ targetAccountId: 'acc-beta' }))?.id).toBe('acc-beta');
    service.clearMemoryQuarantine('acc-alpha', service.getMemoryQuarantineGeneration('acc-alpha'));
    expect((await service.getNextToken({ targetAccountId: 'acc-alpha' }))?.id).toBe('acc-alpha');
  });
  it('honors model-specific upstream lockouts for targeted leases', async () => {
    const { service } = fixture();
    await service.loadAccounts();
    const target = { targetAccountId: 'acc-beta', model: flashModel };
    expect((await service.getNextToken(target))?.id).toBe('acc-beta');
    await service.markFromUpstreamError({
      accountIdOrEmail: 'acc-beta',
      status: 429,
      retryAfter: '60',
      model: flashModel,
    });
    expect(await service.getNextToken(target)).toBeNull();
    expect(
      (await service.getNextToken({ targetAccountId: 'acc-alpha', model: flashModel }))?.id,
    ).toBe('acc-alpha');
  });
  it('does not lease an excluded target, including an email target', async () => {
    const { service } = fixture();
    await service.loadAccounts();
    expect(
      await service.getNextToken({
        targetAccountId: 'BETA@EXAMPLE.COM',
        excludeAccountIds: ['acc-beta'],
        model: flashModel,
      }),
    ).toBeNull();
  });

  it.each(['markAsForbidden', 'markAsRateLimited'] as const)(
    'does not bypass %s for the targeted account',
    async (mark) => {
      const { service } = fixture();
      await service.loadAccounts();
      service[mark]('acc-beta');
      expect(
        await service.getNextToken({
          targetAccountId: 'acc-beta',
          model: flashModel,
        }),
      ).toBeNull();
    },
  );

  it('does not lease a target with depleted model quota', async () => {
    const { service, accounts } = fixture();
    accounts[1].quota!.models[flashModel].percentage = 0;
    await service.loadAccounts();
    expect(
      await service.getNextToken({
        targetAccountId: 'acc-beta',
        model: flashModel,
      }),
    ).toBeNull();
  });

  it('leases the exact targeted account by account ID', async () => {
    const { service } = fixture();
    await service.loadAccounts();

    const leased = await service.getNextToken({
      targetAccountId: 'acc-beta',
      model: flashModel,
    });

    expect(leased).not.toBeNull();
    expect(leased?.id).toBe('acc-beta');
    expect(leased?.email).toBe('beta@example.com');
  });

  it('leases the exact targeted account by email case-insensitively', async () => {
    const { service } = fixture();
    await service.loadAccounts();

    const leased = await service.getNextToken({
      targetAccountId: 'ALPHA@EXAMPLE.COM',
      model: flashModel,
    });

    expect(leased).not.toBeNull();
    expect(leased?.id).toBe('acc-alpha');
  });

  it('returns null when target account does not exist in pool', async () => {
    const { service } = fixture();
    await service.loadAccounts();

    const leased = await service.getNextToken({
      targetAccountId: 'nonexistent-account',
      model: flashModel,
    });

    expect(leased).toBeNull();
  });

  it('returns null when target account does not support requested model', async () => {
    const { service } = fixture();
    await service.loadAccounts();

    const supported = await service.getNextToken({
      targetAccountId: 'acc-alpha',
      model: sonnetModel,
    });
    expect(supported?.id).toBe('acc-alpha');

    const leased = await service.getNextToken({
      targetAccountId: 'acc-beta',
      model: sonnetModel,
    });

    expect(leased).toBeNull();
  });

  it('returns null when target account is validation blocked', async () => {
    const { service } = fixture();
    await service.loadAccounts();

    await service.markValidationRequired({
      accountId: 'acc-alpha',
      verificationUrl: 'https://accounts.google.com/verify',
      description: 'Suspicious activity',
    });

    const leased = await service.getNextToken({
      targetAccountId: 'acc-alpha',
      model: flashModel,
    });

    expect(leased).toBeNull();
  });

  it('returns null and excludes from pool when account is service disabled', async () => {
    const { service } = fixture();
    await service.loadAccounts();

    await service.markServiceDisabled({
      accountId: 'acc-alpha',
      reason: 'TOS_VIOLATION',
      appealUrl: 'https://forms.gle/appeal',
    });

    const targetLeased = await service.getNextToken({
      targetAccountId: 'acc-alpha',
      model: flashModel,
    });
    expect(targetLeased).toBeNull();

    // From pool: only acc-beta should be available
    const poolLeased = await service.getNextToken({
      model: flashModel,
    });
    expect(poolLeased?.id).toBe('acc-beta');
  });
});
