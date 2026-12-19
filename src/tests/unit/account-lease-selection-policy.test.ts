import { describe, expect, it, vi } from 'vitest';
import { AccountLeaseAffinity } from '@/server/gateway/modules/account-lease/policies/account-lease-affinity';
import { createAccount } from './proxy-real-path.harness';
import type { CloudAccountProxyPriorityOverrides } from '@/modules/cloud-account/services/cloud-account-routing.schema';
import {
  AccountLeaseSelectionPolicy,
  type AccountLeaseSelectionConfig,
  type AccountLeaseSelectionRequest,
} from '@/server/gateway/modules/account-lease/policies/account-lease-selection.policy';

interface TestToken {
  email: string;
  proxy_priority?: number;
  proxy_priority_overrides?: CloudAccountProxyPriorityOverrides;
  proxy_enabled?: boolean;
}

function createConfig(
  overrides: Partial<AccountLeaseSelectionConfig> = {},
): AccountLeaseSelectionConfig {
  return {
    quotaAwareSchedulingEnabled: true,
    parityEnabled: false,
    parityShadowEnabled: false,
    schedulingMode: 'balance',
    accountSelectionStrategy: 'balanced',
    maxWaitMs: 0,
    noGoMismatchRateThreshold: 0.15,
    noGoErrorRateThreshold: 0.4,
    ...overrides,
  };
}

function createRequest(
  overrides: Partial<AccountLeaseSelectionRequest<TestToken>> = {},
): AccountLeaseSelectionRequest<TestToken> {
  return {
    allTokens: [
      ['acc-1', { email: 'one@example.com' }],
      ['acc-2', { email: 'two@example.com' }],
    ],
    now: Date.now(),
    accountCooldowns: new Map(),
    rateLimitTracker: {
      isRateLimited: vi.fn().mockReturnValue(false),
      getRemainingWaitSeconds: vi.fn().mockReturnValue(0),
    },
    config: createConfig(),
    logger: {
      warn: vi.fn(),
      error: vi.fn(),
    },
    ...overrides,
  };
}

describe('AccountLeaseSelectionPolicy', () => {
  it.each([
    ['gemini-4-argon-high', 'two'],
    ['gemini-4-argon-low', 'one'],
    ['gemini-4-argon-tiered-high@default', 'one'],
    ['gemini-4-argon-extra-low', 'one'],
    ['gemini-3.1-flash-image-preview-2k-4x3', 'one'],
    ['gemini-4-argon-unlisted', 'two'],
    ['gemini-3.1-flash-image-4k-16x9', 'one'],
    ['gemini-3-flash', 'two'],
    ['claude-sonnet-4-6', 'one'],
  ])('resolves concrete, series and family priority for %s', async (model, expected) => {
    const policy = new AccountLeaseSelectionPolicy();
    const request = createRequest({
      model,
      allTokens: [
        [
          'one',
          {
            email: 'one@example.test',
            proxy_priority: 10,
            proxy_priority_overrides: {
              gemini: 80,
              models: {
                'gemini-4-argon-high': 90,
                'gemini-4-argon-tiered': 90,
                'gemini-4-argon-extra': 90,
                'gemini-4-argon': 5,
                'gemini-3.1-flash-image': 2,
              },
            },
          },
        ],
        ['two', { email: 'two@example.test', proxy_priority: 30 }],
      ],
    });
    expect((await policy.selectCandidate(request))?.[0]).toBe(expected);
  });
  it.each([false, true])(
    'prioritizes only the selected weekly cycle and family (parity=%s)',
    async (parityEnabled) => {
      const now = Date.now();
      const resetAt = now + 60000;
      const quota = {
        models: {},
        quota_groups: [
          {
            display_name: 'Gemini',
            buckets: [
              {
                bucket_id: 'week',
                window: 'weekly',
                remaining_fraction: 0.2,
                reset_time: new Date(resetAt).toISOString(),
              },
            ],
          },
        ],
      };
      const target = { email: 'second@example.com', proxy_priority: 80, quota };
      const request = createRequest({
        now,
        config: createConfig({
          parityEnabled,
          weeklyBoost: { family: 'gemini', targets: [{ id: 'two', resetAt }] },
        }),
        allTokens: [
          ['one', { email: 'first@example.com', proxy_priority: 1 }],
          ['two', target],
        ],
      });
      const select = async (model: string, time = now) =>
        (
          await new AccountLeaseSelectionPolicy().selectCandidate({ ...request, model, now: time })
        )?.[0];
      expect(await select('gemini-3-flash')).toBe('two');
      expect(await select('claude-sonnet-4-6')).toBe('one');
      expect(await select('gemini-3-flash', resetAt)).toBe('one');
      quota.quota_groups[0].buckets[0].remaining_fraction = 0;
      expect(await select('gemini-3-flash')).toBe('one');
      expect(target.proxy_priority).toBe(80);
    },
  );
  it.each([false, true])(
    'ranks the actual route family and falls back to global priority (parity=%s)',
    async (parityEnabled) => {
      const policy = new AccountLeaseSelectionPolicy();
      const request = createRequest({
        config: createConfig({ parityEnabled }),
        allTokens: [
          [
            'one',
            {
              email: 'one@example.com',
              proxy_priority: 20,
              proxy_priority_overrides: { gemini: 40, claude: 1 },
            },
          ],
          [
            'two',
            {
              email: 'two@example.com',
              proxy_priority: 30,
              proxy_priority_overrides: { gemini: 5 },
            },
          ],
        ],
      });

      expect((await policy.selectCandidate({ ...request, model: 'gemini-3-flash' }))?.[0]).toBe(
        'two',
      );
      expect((await policy.selectCandidate({ ...request, model: 'claude-sonnet-4-6' }))?.[0]).toBe(
        'one',
      );
      expect((await policy.selectCandidate({ ...request, model: 'custom-model' }))?.[0]).toBe(
        'one',
      );
      expect(
        (
          await policy.selectCandidate({
            ...request,
            model: 'custom-model',
            resolvePriorityModel: () => 'models/gemini-3-flash',
          })
        )?.[0],
      ).toBe('two');
    },
  );

  it.each([false, true])(
    'cache-first only waits for a sticky account still in the eligible request pool (excluded=%s)',
    async (excluded) => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      try {
        const policy = new AccountLeaseSelectionPolicy();
        policy.bindSession('session', 'acc-1', 60_000);
        const request = createRequest({
          sessionKey: 'session',
          config: createConfig({
            parityEnabled: true,
            schedulingMode: 'cache-first',
            maxWaitMs: 10_000,
          }),
          rateLimitTracker: {
            isRateLimited: (id) => id === 'acc-1' && Date.now() < 5_000,
            getRemainingWaitSeconds: (id) => (id === 'acc-1' ? 5 : 0),
          },
        });
        if (excluded) {
          request.allTokens = request.allTokens.slice(1);
        }
        const result = policy.selectCandidate(request);
        await vi.runAllTimersAsync();
        expect((await result)?.[0]).toBe(excluded ? 'acc-2' : 'acc-1');
        expect(Date.now()).toBe(excluded ? 0 : 5_000);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([false, true])(
    'keeps one account across independent requests in account-first mode (parity=%s)',
    async (parityEnabled) => {
      const policy = new AccountLeaseSelectionPolicy();
      const request = createRequest({
        model: 'claude-sonnet',
        config: createConfig({ parityEnabled, accountSelectionStrategy: 'account-first' }),
      });
      const selected = [];
      for (let index = 0; index < 4; index++) {
        selected.push(
          (await policy.selectCandidate({ ...request, sessionKey: `session-${index}` }))?.[0],
        );
      }
      expect(selected).toEqual(['acc-1', 'acc-1', 'acc-1', 'acc-1']);
    },
  );

  it('fails over on a cooldown and retains the replacement after the original account recovers', async () => {
    const affinity = new AccountLeaseAffinity();
    const policy = new AccountLeaseSelectionPolicy(affinity);
    const request = createRequest({
      model: 'claude-sonnet',
      config: createConfig({ accountSelectionStrategy: 'account-first' }),
    });
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-1');
    request.accountCooldowns.set('acc-1', request.now + 30_000);
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-2');
    const replacement = createAccount('acc-2');
    affinity.prepare(undefined, request.model)(replacement, () => true);
    affinity.commit(replacement);
    request.accountCooldowns.clear();
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-2');
  });

  it('honors model rate limits, exhausted quotas, excluded accounts, and an empty pool', async () => {
    const policy = new AccountLeaseSelectionPolicy();
    const request = createRequest({
      model: 'claude-sonnet',
      config: createConfig({ accountSelectionStrategy: 'account-first' }),
    });
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-1');
    expect(
      (
        await policy.selectCandidate({
          ...request,
          rateLimitTracker: {
            isRateLimited: (id) => id === 'acc-1',
            getRemainingWaitSeconds: () => 30,
          },
        })
      )?.[0],
    ).toBe('acc-2');
    expect(
      (
        await policy.selectCandidate({
          ...request,
          getModelQuota: (id) => (id === 'acc-2' ? 0 : 80),
        })
      )?.[0],
    ).toBe('acc-1');
    expect(
      (await policy.selectCandidate({ ...request, allTokens: request.allTokens.slice(1) }))?.[0],
    ).toBe('acc-2');
    expect(await policy.selectCandidate({ ...request, allTokens: [] })).toBeNull();
    expect(await policy.selectCandidate({ ...request, getModelQuota: () => 0 })).toBeNull();
  });

  it('filters disabled accounts and selects only the lowest available priority group', async () => {
    const policy = new AccountLeaseSelectionPolicy();
    const request = createRequest({
      allTokens: [
        ['low-priority', { email: 'low@example.com', proxy_priority: 50 }],
        ['preferred-priority', { email: 'preferred@example.com', proxy_priority: 10 }],
        [
          'disabled-priority',
          { email: 'disabled@example.com', proxy_priority: 1, proxy_enabled: false },
        ],
        ['same-priority', { email: 'same@example.com', proxy_priority: 10 }],
      ],
      config: createConfig({ accountSelectionStrategy: 'account-first' }),
    });

    expect((await policy.selectCandidate(request))?.[0]).toBe('preferred-priority');
    expect(
      (
        await policy.selectCandidate({
          ...request,
          config: { ...request.config, preferredAccountId: 'low-priority' },
        })
      )?.[0],
    ).toBe('low-priority');
    expect(
      (await policy.selectCandidate({ ...request, allTokens: request.allTokens.slice(0, 3) }))?.[0],
    ).toBe('preferred-priority');
  });

  it('waits for a low-quota cache-first session before considering an idle higher-quota account', async () => {
    vi.useFakeTimers();
    try {
      const policy = new AccountLeaseSelectionPolicy();
      const now = Date.now();
      const request = createRequest({
        now,
        sessionKey: 'waiting',
        model: 'claude-sonnet',
        config: createConfig({
          parityEnabled: true,
          schedulingMode: 'cache-first',
          maxWaitMs: 2000,
        }),
        accountCooldowns: new Map([['acc-2', now + 500]]),
        getModelQuota: (id) => (id === 'acc-2' ? 10 : 95),
      });
      policy.bindSession('waiting', 'acc-2', now + 30000);
      const chosen = policy
        .selectCandidate(request)
        .then((entry) => ({ id: entry?.[0], elapsed: Date.now() - now }));
      await vi.advanceTimersByTimeAsync(2000);
      expect(await chosen).toEqual({ id: 'acc-2', elapsed: 500 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains existing conversation bindings and explicit preferred accounts', async () => {
    const policy = new AccountLeaseSelectionPolicy();
    const request = createRequest({
      model: 'claude-sonnet',
      sessionKey: 'existing',
      config: createConfig({ accountSelectionStrategy: 'account-first' }),
    });
    policy.bindSession('existing', 'acc-2', request.now + 30_000);
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-2');
    expect(
      (
        await policy.selectCandidate({
          ...request,
          config: { ...request.config, preferredAccountId: 'acc-1' },
        })
      )?.[0],
    ).toBe('acc-1');
  });

  it('keeps model preferences separate and clears them on account removal or strategy changes', async () => {
    const affinity = new AccountLeaseAffinity();
    const policy = new AccountLeaseSelectionPolicy(affinity);
    const request = createRequest({
      model: 'claude-sonnet',
      config: createConfig({ accountSelectionStrategy: 'account-first' }),
    });
    const successfulReplacement = async () => {
      await policy.selectCandidate({ ...request, allTokens: request.allTokens.slice(1) });
      const token = createAccount('acc-2');
      affinity.prepare(undefined, request.model)(token, () => true);
      affinity.commit(token);
    };
    await successfulReplacement();
    expect((await policy.selectCandidate({ ...request, model: 'gemini-flash' }))?.[0]).toBe(
      'acc-1',
    );
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-2');
    policy.clearAccountSessions('acc-2');
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-1');
    await successfulReplacement();
    await policy.selectCandidate({ ...request, config: createConfig() });
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-1');
    await successfulReplacement();
    policy.resetSelectionState();
    expect((await policy.selectCandidate(request))?.[0]).toBe('acc-1');
  });

  it('uses preferred account when parity scheduling is enabled', async () => {
    const policy = new AccountLeaseSelectionPolicy();

    const selected = await policy.selectCandidate(
      createRequest({
        config: createConfig({
          parityEnabled: true,
          preferredAccountId: 'acc-2',
        }),
      }),
    );

    expect(selected?.[0]).toBe('acc-2');
  });

  it('blocks parity after a shadow mismatch crosses the no-go threshold', async () => {
    const policy = new AccountLeaseSelectionPolicy();

    const shadowSelected = await policy.selectCandidate(
      createRequest({
        config: createConfig({
          parityShadowEnabled: true,
          preferredAccountId: 'acc-2',
          noGoMismatchRateThreshold: 0,
        }),
      }),
    );
    expect(shadowSelected?.[0]).toBe('acc-1');
    expect(policy.getShadowComparisonCount()).toBe(1);
    expect(policy.isNoGoBlocked()).toBe(true);

    policy.resetSelectionState();
    const blockedSelected = await policy.selectCandidate(
      createRequest({
        config: createConfig({
          parityEnabled: true,
          preferredAccountId: 'acc-2',
        }),
      }),
    );
    expect(blockedSelected?.[0]).toBe('acc-1');
  });

  it('applies model-scoped rate limits in legacy scheduling mode', async () => {
    const policy = new AccountLeaseSelectionPolicy();
    const isRateLimited = vi.fn((accountId: string, model?: string) => {
      expect(model).toBe('gemini-3.1-pro-high');
      return accountId === 'acc-1';
    });

    const selected = await policy.selectCandidate(
      createRequest({
        model: 'gemini-3.1-pro-high',
        rateLimitTracker: {
          isRateLimited,
          getRemainingWaitSeconds: vi.fn().mockReturnValue(30),
        },
      }),
    );

    expect(selected?.[0]).toBe('acc-2');
    expect(isRateLimited).toHaveBeenCalledWith('acc-1', 'gemini-3.1-pro-high');
  });

  it('reads the requested model wait when every account is rate limited', async () => {
    const policy = new AccountLeaseSelectionPolicy();
    const getRemainingWaitSeconds = vi.fn().mockReturnValue(30);

    const selected = await policy.selectCandidate(
      createRequest({
        model: 'gemini-3.1-flash-image',
        rateLimitTracker: {
          isRateLimited: vi.fn().mockReturnValue(true),
          getRemainingWaitSeconds,
        },
      }),
    );

    expect(selected).toBeNull();
    expect(getRemainingWaitSeconds).toHaveBeenCalledWith('acc-1', 'gemini-3.1-flash-image');
    expect(getRemainingWaitSeconds).toHaveBeenCalledWith('acc-2', 'gemini-3.1-flash-image');
  });

  it.each([
    { quotaAware: true, expected: ['acc-1', 'acc-1', 'acc-1', 'acc-2', 'acc-1'] },
    { quotaAware: false, expected: ['acc-1', 'acc-2', 'acc-1', 'acc-2', 'acc-1'] },
  ])(
    'rotates accounts with known positive or unknown quota and skips depleted accounts (weighted=$quotaAware)',
    async ({ quotaAware, expected }) => {
      const policy = new AccountLeaseSelectionPolicy();
      const quotaByAccount = new Map([
        ['acc-0', 0],
        ['acc-1', 90],
      ]);
      const request = createRequest({
        model: 'gemini-3-pro',
        getModelQuota: (accountId) => quotaByAccount.get(accountId),
        config: createConfig({ quotaAwareSchedulingEnabled: quotaAware }),
      });
      request.allTokens.push(['acc-0', { email: 'depleted@example.com' }]);

      const selections = await Promise.all(expected.map(() => policy.selectCandidate(request)));
      expect(selections.map((entry) => entry?.[0])).toEqual(expected);
    },
  );
});
