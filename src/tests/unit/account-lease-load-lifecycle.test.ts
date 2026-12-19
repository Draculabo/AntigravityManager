import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountLeaseTokenCache } from '@/server/gateway/modules/account-lease/stores/account-lease-token.store';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';
import type { AccountLeaseTokenData } from '@/server/gateway/modules/account-lease/interfaces/account-lease-token-types';
import type {
  AccountLeaseAccountStore,
  AccountLeaseUpstream,
} from '@/server/gateway/modules/account-lease/interfaces/account-lease-adapters';
import type { CloudAccount } from '@/modules/cloud-account/types';
import {
  RateLimitReason,
  RateLimitTrackerService,
} from '@/server/gateway/shared/services/rate-limit-tracker.service';
import { ModelAvailabilityService } from '@/server/gateway/shared/services/model-availability.service';
import { createAccount } from './proxy-real-path.harness';

const services: AccountLeaseService[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) {
    await service.onModuleDestroy();
  }
});
function fixture() {
  const accounts = [createAccount('load-a')];
  const store: AccountLeaseAccountStore = {
    getAccounts: vi.fn(async () => structuredClone(accounts)),
    getAccount: vi.fn(async (id) => structuredClone(accounts.find((account) => account.id === id))),
    async compareAndUpdateToken(id, _expected, token, guard) {
      await this.updateToken(id, token, guard);
      return true;
    },
    updateToken: vi.fn(),
    updateQuota: vi.fn(),
    mutateHealth: vi.fn(),
  };
  const upstream: AccountLeaseUpstream = {
    refreshAccessToken: vi.fn(),
    fetchQuota: vi.fn(),
    fetchProjectId: vi.fn(),
    normalizeRefreshedOAuthClientKey: vi.fn(),
  };
  const cache = new Map<string, AccountLeaseTokenData>();
  const applyQuotaSnapshot = vi.fn();
  const policy = new AccountLeaseTokenCache({
    accountStore: store,
    getTokenCache: () => cache,
    applyQuotaSnapshot,
    logger: { error: vi.fn(), log: vi.fn() },
  });
  const tracker = new RateLimitTrackerService();
  const availability = new ModelAvailabilityService();
  const lease = new AccountLeaseService(store, upstream, tracker, availability);
  services.push(lease);
  return {
    accounts,
    store,
    upstream,
    cache,
    policy,
    applyQuotaSnapshot,
    tracker,
    lease,
    availability,
  };
}

describe('account-cache load publication', () => {
  it('admits an eligible Plus account but respects a later model denial in a Pro pool', async () => {
    const { accounts, lease, availability, upstream } = fixture();
    const model = 'gemini-4-carbon-xhigh';
    accounts[0].quota = {
      subscription_tier: 'plus',
      models: { [model]: { percentage: 70, resetTime: '' } },
    };
    accounts.push({
      ...createAccount('load-pro'),
      quota: { subscription_tier: 'pro', models: { [model]: { percentage: 80, resetTime: '' } } },
    });
    await lease.loadAccounts();
    const request = { model, physicalTarget: true, allowSelectionWait: false };
    expect((await lease.getNextToken({ ...request, targetAccountId: 'load-a' }))?.id).toBe(
      'load-a',
    );
    availability.mark('load-a', model, 'model_forbidden');
    expect(await lease.getNextToken({ ...request, targetAccountId: 'load-a' })).toBeNull();
    expect((await lease.getNextToken(request))?.id).toBe('load-pro');
    expect(upstream.fetchQuota).not.toHaveBeenCalled();
  });
  it('retains offline model evidence on restart without granting a sibling Pro account the same model', async () => {
    const carbon = 'gemini-4-carbon-xhigh';
    const source = fixture();
    source.accounts[0].quota = {
      subscription_tier: 'PRO',
      models: { [carbon]: { percentage: 90, resetTime: '' } },
    };
    source.accounts.push({
      ...createAccount('load-b'),
      quota: {
        subscription_tier: 'PRO',
        models: { 'gemini-4-neon-high': { percentage: 95, resetTime: '' } },
      },
    });
    await source.lease.loadAccounts();
    const restarted = fixture();
    restarted.accounts.splice(0, 1, ...structuredClone(source.accounts));
    await restarted.lease.loadAccounts();
    expect(restarted.lease.getAllRawQuotaModels()).toEqual(new Set([carbon, 'gemini-4-neon-high']));
    expect(
      (
        await restarted.lease.getNextToken({
          model: carbon,
          targetAccountId: 'load-a',
          physicalTarget: true,
        })
      )?.id,
    ).toBe('load-a');
    expect(
      await restarted.lease.getNextToken({
        model: carbon,
        targetAccountId: 'load-b',
        physicalTarget: true,
      }),
    ).toBeNull();
    expect(restarted.upstream.fetchQuota).not.toHaveBeenCalled();
  });

  it('stops leasing the last disabled account without losing synced directory evidence on restart', async () => {
    const { lease, accounts } = fixture();
    const model = 'gemini-4-carbon-xhigh';
    accounts[0].quota = { models: { [model]: { percentage: 100, resetTime: '' } } };
    await lease.loadAccounts();
    expect(lease.getModelDetailAvailability(model, true)).toBe('available');
    accounts[0].proxy_enabled = false;
    await lease.reloadAllAccountsOrThrow();
    expect(await lease.getNextToken({ model, physicalTarget: true })).toBeNull();
    const restarted = fixture();
    restarted.accounts[0] = structuredClone(accounts[0]);
    await restarted.lease.loadAccounts();
    expect(await restarted.lease.hasModelDirectoryEvidence()).toBe(true);
    expect(restarted.lease.getModelDetailAvailability(model, true)).toBe('no-accounts');
    expect(await restarted.lease.getNextToken({ model, physicalTarget: true })).toBeNull();
  });

  it('keeps discovery available through a cancelled catalog reload and publishes the next refresh', async () => {
    const { accounts, store, lease } = fixture();
    const quota = (model: string) => ({ models: { [model]: { percentage: 95, resetTime: '' } } });
    accounts[0].quota = quota('gemini-3-flash');
    await lease.loadAccounts();
    const started = Promise.withResolvers<void>();
    const read = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts).mockImplementationOnce(() => {
      started.resolve();
      return read.promise;
    });
    const pending = lease.reloadAllAccountsOrThrow();
    await started.promise;
    const during = lease.getAllRawQuotaModels();
    const cancelled = new DOMException('Cancelled', 'AbortError');
    read.reject(cancelled);
    await expect(pending).rejects.toBe(cancelled);
    expect(during).toEqual(new Set(['gemini-3-flash']));
    expect(lease.getAllRawQuotaModels()).toEqual(during);
    accounts[0].quota = quota('claude-sonnet-4-6');
    await lease.reloadAllAccountsOrThrow();
    expect(lease.getAllRawQuotaModels()).toEqual(new Set(['claude-sonnet-4-6']));
  }, 5000);

  it.each(['model', 'account'])(
    'switches a committed session after restriction by %s',
    async (scope) => {
      const { accounts, lease, availability } = fixture();
      accounts.push(createAccount('load-b'));
      const model = 'gemini-3.8-flash-high';
      const sessionKey = 'scope-check';
      for (const account of accounts) {
        account.quota = { models: { [model]: { percentage: 95, resetTime: '' } } };
      }
      await lease.loadAccounts();
      const first = await lease.getNextToken({ sessionKey, model });
      if (!first) {
        throw new Error('Missing first candidate');
      }
      lease.commitSession(first);
      expect(lease.hasSessionBinding(sessionKey, first.id)).toBe(true);
      if (scope === 'model') {
        availability.mark(first.id, model, 'model_forbidden');
      } else {
        const stored = accounts.find((account) => account.id === first.id);
        if (!stored) {
          throw new Error('Missing stored candidate');
        }
        stored.health = {
          service_disabled: { status: 'disabled', reason: 'TOS', detected_at_ms: Date.now() },
        };
        await lease.reloadAllAccountsOrThrow();
      }
      const next = await lease.getNextToken({ sessionKey, model, allowSelectionWait: false });
      if (!next) {
        throw new Error('Missing eligible fallback');
      }
      expect(next.id).not.toBe(first.id);
      lease.commitSession(next);
      expect(lease.hasSessionBinding(sessionKey, first.id)).toBe(false);
      expect(lease.hasSessionBinding(sessionKey, next.id)).toBe(true);
    },
  );

  it('forgets deleted account state while retaining the other account and its quota protection', async () => {
    const { accounts, lease, tracker, availability } = fixture();
    accounts.push(createAccount('load-b'));
    await lease.loadAccounts();
    const selected = await lease.getNextToken({ sessionKey: 'deleted-session' });
    if (!selected) {
      throw new Error('Missing selected fixture account');
    }
    lease.commitSession(selected);
    lease.markAsForbidden('load-a');
    const reset = new Date(Date.now() + 3_600_000).toISOString();
    for (const id of ['load-a', 'load-b']) {
      tracker.setLockoutUntilIso(id, reset, RateLimitReason.QuotaExhausted, 'claude-sonnet');
      availability.mark(id, 'gemini-3-pro', 'model_forbidden');
    }
    const retained = availability.getSnapshot().filter((entry) => entry.accountId === 'load-b');
    accounts.splice(0, 1);
    lease.forgetDeletedAccount('load-a');
    expect(lease.getAccountCount()).toBe(1);
    expect(lease.isRateLimited('load-a', 'claude-sonnet')).toBe(false);
    expect(tracker.hasActiveQuotaLock('load-b', 'claude-sonnet')).toBe(true);
    expect(availability.getSnapshot()).toEqual(retained);
    expect((await lease.getNextToken({ sessionKey: 'deleted-session' }))?.id).toBe('load-b');
  });

  it('evicts the deleted account even when availability persistence fails', async () => {
    const { accounts, lease, tracker, availability } = fixture();
    accounts.push(createAccount('load-b'));
    await lease.loadAccounts();
    const failure = new Error('Synthetic availability cleanup failure');
    vi.spyOn(availability, 'clearAccountOrThrow').mockImplementationOnce(() => {
      throw failure;
    });
    tracker.setLockoutUntilIso(
      'load-b',
      new Date(Date.now() + 3_600_000).toISOString(),
      RateLimitReason.QuotaExhausted,
      'claude-sonnet',
    );
    expect(() => lease.forgetDeletedAccount('load-a')).toThrow(failure);
    expect(lease.getAccountCount()).toBe(1);
    expect((await lease.getNextToken())?.id).toBe('load-b');
    expect(tracker.hasActiveQuotaLock('load-b', 'claude-sonnet')).toBe(true);
    lease.forgetDeletedAccount('load-a');
    expect(lease.getAccountCount()).toBe(1);
  });

  it('does not re-create a fallback quota lock after deletion during a realtime probe', async () => {
    const { lease, upstream, tracker, store } = fixture();
    await lease.loadAccounts();
    const entered = Promise.withResolvers<void>();
    const probe = Promise.withResolvers<Awaited<ReturnType<AccountLeaseUpstream['fetchQuota']>>>();
    vi.mocked(upstream.fetchQuota).mockImplementation(() => {
      entered.resolve();
      return probe.promise;
    });
    const pending = lease.markFromUpstreamError({
      accountIdOrEmail: 'load-a',
      status: 429,
      model: 'claude-sonnet',
      body: 'quota exhausted',
    });
    await entered.promise;
    lease.forgetDeletedAccount('load-a');
    probe.reject(new Error('Synthetic late probe failure'));
    await pending;
    expect(lease.getAccountCount()).toBe(0);
    expect(tracker.isRateLimited('load-a', 'claude-sonnet')).toBe(false);
    expect(store.updateQuota).not.toHaveBeenCalled();
  });

  it('waits for the newest requested snapshot even when the old read finishes first', async () => {
    const { store, cache, policy } = fixture();
    await policy.loadAccounts();
    const old = Promise.withResolvers<CloudAccount[]>();
    const current = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const first = policy.loadAccounts();
    const second = policy.loadAccounts();
    old.resolve([createAccount('obsolete')]);
    expect(await first).toBe(0);
    expect([...cache.keys()]).toEqual(['load-a']);
    current.resolve([createAccount('current')]);
    expect(await second).toBe(1);
    expect([...cache.keys()]).toEqual(['current']);
  });

  it('rejects a store snapshot after a same-valued live cache entry was replaced', async () => {
    const { store, cache, policy } = fixture();
    await policy.loadAccounts();
    const old = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts).mockReturnValueOnce(old.promise);
    const pending = policy.loadAccounts();
    const original = cache.get('load-a');
    if (!original) {
      throw new Error('Fixture entry missing');
    }
    const replacement = { ...original };
    cache.set('load-a', replacement);
    old.resolve([createAccount('load-a')]);
    expect(await pending).toBe(0);
    expect(cache.get('load-a')).toBe(replacement);
  });

  it('preserves a live OAuth block added while a storage read is pending', async () => {
    const { store, lease } = fixture();
    await lease.loadAccounts();
    const old = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts).mockReturnValueOnce(old.promise);
    const pending = lease.loadAccounts();
    expect(lease.updateAccountOAuthHealth('load-a', { refresh_blocked: true })).toBe(true);
    old.resolve([createAccount('load-a')]);
    expect(await pending).toBe(0);
    expect(await lease.getNextToken()).toBeNull();
  });

  it('allows a fresh stored snapshot after eviction without retaining an account tombstone', async () => {
    const { accounts, lease } = fixture();
    await lease.loadAccounts();
    expect(lease.evictAccount('load-a')).toBe(true);
    accounts[0].token.refresh_token = 'new-login-refresh';
    expect(await lease.loadAccounts()).toBe(1);
    expect((await lease.getNextToken())?.token.refresh_token).toBe('new-login-refresh');
  });

  it('does not let an obsolete conditional OAuth eviction cancel a current load', async () => {
    const { accounts, store, lease } = fixture();
    await lease.loadAccounts();
    const current = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts).mockReturnValueOnce(current.promise);
    const pending = lease.loadAccounts();
    expect(
      lease.evictAccount('load-a', { email: 'load-a@example.com', refreshToken: 'obsolete' }),
    ).toBe(false);
    accounts.splice(0, accounts.length, createAccount('load-current'));
    current.resolve(structuredClone(accounts));
    expect(await pending).toBe(1);
    expect((await lease.getNextToken())?.id).toBe('load-current');
  });

  it('does not let an older load overwrite a newer published snapshot or its forwarding', async () => {
    const { store, cache, policy, applyQuotaSnapshot } = fixture();
    const old = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce([createAccount('load-new')]);
    const first = policy.loadAccounts();
    expect(await policy.loadAccounts()).toBe(1);
    old.resolve([createAccount('load-old')]);
    expect(await first).toBe(0);
    expect([...cache.keys()]).toEqual(['load-new']);
    expect(applyQuotaSnapshot).toHaveBeenCalledTimes(1);
  });

  it('keeps the published pool when a newer load fails and the old load later succeeds', async () => {
    const { store, cache, policy } = fixture();
    await policy.loadAccounts();
    const original = cache.get('load-a');
    const old = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts)
      .mockReturnValueOnce(old.promise)
      .mockRejectedValueOnce(new Error('synthetic store failure'));
    const first = policy.loadAccounts();
    expect(await policy.loadAccounts()).toBe(0);
    old.resolve([createAccount('stale-pool')]);
    expect(await first).toBe(0);
    expect([...cache.keys()]).toEqual(['load-a']);
    expect(cache.get('load-a')).toBe(original);
  });

  it.each(['access_token', 'project_id'] as const)(
    'does not overwrite a live %s update while storage is pending',
    async (field) => {
      const { store, cache, policy, applyQuotaSnapshot } = fixture();
      await policy.loadAccounts();
      applyQuotaSnapshot.mockClear();
      const old = Promise.withResolvers<CloudAccount[]>();
      vi.mocked(store.getAccounts).mockReturnValueOnce(old.promise);
      const pending = policy.loadAccounts();
      const live = cache.get('load-a');
      if (!live) {
        throw new Error('Fixture entry missing');
      }
      live[field] = 'new-live-value';
      old.resolve([createAccount('load-a')]);
      expect(await pending).toBe(0);
      expect(cache.get('load-a')).toBe(live);
      expect(cache.get('load-a')?.[field]).toBe('new-live-value');
      expect(applyQuotaSnapshot).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    'refuses an in-flight snapshot after eviction even if the cache was empty (%s)',
    async (seeded) => {
      const { store, lease } = fixture();
      if (seeded) {
        await lease.loadAccounts();
      }
      const old = Promise.withResolvers<CloudAccount[]>();
      vi.mocked(store.getAccounts).mockReturnValueOnce(old.promise);
      const pending = lease.loadAccounts();
      expect(lease.evictAccount('load-a')).toBe(seeded);
      old.resolve([createAccount('load-a')]);
      expect(await pending).toBe(0);
      expect(lease.getAccountCount()).toBe(0);
    },
  );

  it('retains live model locks admitted while a validation recovery is reading the pool', async () => {
    const { accounts, store, tracker, lease } = fixture();
    accounts.push(createAccount('load-b'));
    await lease.loadAccounts();
    const pending = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts).mockReturnValueOnce(pending.promise);
    const reload = lease.reloadAllAccountsOrThrow('validation-recovery');
    const model = 'gemini-3-flash-agent';
    for (const accountId of ['load-a', 'load-b']) {
      tracker.trackFromUpstreamError({
        accountId,
        model,
        status: 429,
        body: 'RATE_LIMIT_EXCEEDED',
        retryAfter: '60',
        backoffSteps: [60],
      });
    }
    lease.markModelSuccess('load-a', 'claude-sonnet-4-6-thinking');
    pending.resolve(structuredClone(accounts));
    await reload;
    expect(tracker.getRemainingWaitSeconds('load-a', model)).toBeGreaterThan(0);
    expect(tracker.getRemainingWaitSeconds('load-b', model)).toBeGreaterThan(0);
    lease.markModelSuccess('load-a', model);
    expect(tracker.getRemainingWaitSeconds('load-a', model)).toBe(0);
    expect(tracker.getRemainingWaitSeconds('load-b', model)).toBeGreaterThan(0);
  });
  it('keeps strict reload invalidation from clearing an unrelated live quota lock', async () => {
    const { store, lease, tracker } = fixture();
    await lease.loadAccounts();
    const old = Promise.withResolvers<CloudAccount[]>();
    vi.mocked(store.getAccounts).mockReturnValueOnce(old.promise);
    const settled = Promise.allSettled([lease.reloadAllAccountsOrThrow()]);
    tracker.setLockoutUntilIso(
      'unrelated',
      new Date(Date.now() + 3_600_000).toISOString(),
      RateLimitReason.QuotaExhausted,
      'claude-sonnet',
    );
    lease.evictAccount('load-a');
    old.resolve([createAccount('load-a')]);
    expect((await settled)[0]).toMatchObject({
      status: 'rejected',
      reason: { name: 'AccountLeaseLoadSupersededError' },
    });
    expect(tracker.hasActiveQuotaLock('unrelated', 'claude-sonnet')).toBe(true);
    expect(lease.getAccountCount()).toBe(0);
  });
});
