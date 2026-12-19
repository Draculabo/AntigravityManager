import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOCAL_ACCEPTANCE_ACCOUNT_ID_ENV,
  LOCAL_ACCEPTANCE_CA_CERT_PATH_ENV,
  LOCAL_ACCEPTANCE_MODE_ENV,
  LOCAL_ACCEPTANCE_PROXY_URL,
  LOCAL_ACCEPTANCE_PROXY_URL_ENV,
  isLocalAcceptanceStopped,
} from '@/server/gateway/common/local-acceptance-guard';
import {
  GoogleApiHttpError,
  GoogleAPIService,
} from '@/modules/cloud-account/services/GoogleAPIService';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';
import type {
  AccountLeaseAccountStore,
  AccountLeaseUpstream,
} from '@/server/gateway/modules/account-lease/interfaces/account-lease-adapters';
import { googleAccountLeaseUpstreamAdapter } from '@/server/gateway/modules/account-lease/interfaces/account-lease-adapters';
import type { CloudAccount } from '@/modules/cloud-account/types';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('AccountLeaseService adapters', () => {
  it('uses storage and upstream adapters to hydrate a missing project id', async () => {
    const account: CloudAccount = {
      id: 'acc-1',
      provider: 'google',
      email: 'lease@example.com',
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

    const accountStore: AccountLeaseAccountStore = {
      getAccounts: vi.fn().mockResolvedValue([account]),
      getAccount: vi.fn(async () => structuredClone(account)),
      updateToken: vi.fn().mockResolvedValue(undefined),
      compareAndUpdateToken: vi.fn(async (_id, _expected, token, guard) => {
        guard?.(structuredClone(account));
        account.token = structuredClone(token);
        return true;
      }),
      updateQuota: vi.fn().mockResolvedValue(undefined),
      mutateHealth: vi.fn(),
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(),
      fetchProjectId: vi.fn().mockResolvedValue('resolved-project'),
      normalizeRefreshedOAuthClientKey: vi.fn(),
    };

    const service = new AccountLeaseService(accountStore, upstream);
    const lease = await service.getNextToken();

    expect(lease?.token.project_id).toBe('resolved-project');
    expect(upstream.fetchProjectId).toHaveBeenCalledWith('access-token', undefined);
    // Hydration publishes the lease before its queued persistence finishes.
    await service.onModuleDestroy();
    expect(accountStore.compareAndUpdateToken).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({ access_token: 'access-token' }),
      expect.objectContaining({
        project_id: 'resolved-project',
      }),
      expect.any(Function),
    );
  });

  it('pins project discovery to Proxyman and stops the active lease after a 429', async () => {
    const accountId = 'e7b5ddf3-56ff-4e28-b47d-150a23b7e893';
    const account: CloudAccount = {
      id: accountId,
      provider: 'google',
      email: 'lease@example.com',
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
    const accountStore: AccountLeaseAccountStore = {
      getAccounts: vi.fn().mockResolvedValue([account]),
      getAccount: vi.fn(async () => structuredClone(account)),
      updateToken: vi.fn(),
      compareAndUpdateToken: vi.fn().mockResolvedValue(true),
      updateQuota: vi.fn(),
      mutateHealth: vi.fn(),
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(),
      fetchProjectId: vi.fn().mockRejectedValue(new GoogleApiHttpError(429, 'HTTP 429')),
      normalizeRefreshedOAuthClientKey: vi.fn(),
    };
    vi.stubEnv(LOCAL_ACCEPTANCE_MODE_ENV, '1');
    vi.stubEnv(LOCAL_ACCEPTANCE_ACCOUNT_ID_ENV, accountId);
    vi.stubEnv(LOCAL_ACCEPTANCE_PROXY_URL_ENV, LOCAL_ACCEPTANCE_PROXY_URL);
    vi.stubEnv(LOCAL_ACCEPTANCE_CA_CERT_PATH_ENV, process.execPath);
    vi.stubEnv('NODE_EXTRA_CA_CERTS', process.execPath);
    const fetchProjectId = vi
      .spyOn(GoogleAPIService, 'fetchProjectId')
      .mockResolvedValue('project');
    const service = new AccountLeaseService(accountStore, upstream);

    try {
      await expect(googleAccountLeaseUpstreamAdapter.fetchProjectId('access-token')).resolves.toBe(
        'project',
      );
      expect(fetchProjectId).toHaveBeenCalledWith(
        'access-token',
        LOCAL_ACCEPTANCE_PROXY_URL,
        undefined,
        {
          stopOn429: true,
        },
      );
      vi.restoreAllMocks();
      await expect(service.getNextToken()).resolves.toBeNull();
      expect(upstream.fetchProjectId).toHaveBeenCalledOnce();
      expect(isLocalAcceptanceStopped()).toBe(true);
    } finally {
      await service.onModuleDestroy();
    }
  });
});
