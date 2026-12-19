import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CloudAccountSettingsStore } from '@/modules/cloud-account/persistence/cloud-account-settings-store';
import {
  canWarmAccount,
  selectWeeklyWarmupCandidates,
  WeeklyWarmupService,
  type WeeklyWarmupHistory,
} from '@/modules/cloud-account/services/WeeklyWarmupService';
import type {
  WeeklyWarmupConfig,
  WeeklyWarmupExecutor,
} from '@/modules/cloud-account/services/weekly-warmup-contract';
import type { CloudAccount } from '@/modules/cloud-account/types';
import { GoogleAPIService } from '@/modules/cloud-account/services/GoogleAPIService';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';

vi.mock('@/modules/cloud-account/persistence/cloud-account-settings-store');
vi.mock('@/shared/logging/logger');
vi.mock('@/modules/cloud-account/services/GoogleAPIService');
vi.mock('@/modules/cloud-account/persistence/cloudHandler');

const RESET_TIME = '2026-09-01T00:00:00Z';
const RESET_TIMESTAMP = Date.parse(RESET_TIME);
const CONFIG: WeeklyWarmupConfig = { enabled: true, groups: ['claude', 'gemini'] };
const storedAccounts = new Map<string, CloudAccount>();

function makeAccount(
  id: string,
  groupName: string,
  bucketId: string,
  resetTime = RESET_TIME,
): CloudAccount {
  const value: CloudAccount = {
    id,
    provider: 'google',
    email: `${id}@example.com`,
    token: {
      access_token: `token-${id}`,
      refresh_token: `refresh-${id}`,
      expires_in: 3600,
      expiry_timestamp: 9999999999,
      token_type: 'Bearer',
      project_id: `project-${id}`,
    },
    quota: {
      models: {
        [groupName.toLowerCase().includes('claude') || groupName.toLowerCase().includes('3p')
          ? 'claude-sonnet-4-6-thinking'
          : 'gemini-3-flash-agent']: {
          percentage: 100,
          resetTime,
        },
      },
      quota_groups: [
        {
          display_name: groupName,
          buckets: [
            {
              bucket_id: bucketId,
              window: 'weekly',
              remaining_fraction: 1,
              reset_time: resetTime,
            },
          ],
        },
      ],
    },
    created_at: 1,
    last_used: 1,
    status: 'active',
  };
  storedAccounts.set(id, value);
  return value;
}

describe('weekly warmup candidate selection', () => {
  const emptyHistory: WeeklyWarmupHistory = { version: 1, entries: {} };

  it('accepts legacy account status but respects each independent warmup block', () => {
    const account = makeAccount('legacy', 'Gemini', 'weekly');
    delete account.status;
    account.status_reason = 'unrelated';
    expect(canWarmAccount(account)).toBe(true);
    expect(canWarmAccount({ ...account, status_reason: 'oauth_reauth' })).toBe(false);
    expect(
      canWarmAccount({
        ...account,
        health: {
          service_disabled: {
            status: 'disabled',
            reason: 'disabled',
            detected_at_ms: RESET_TIMESTAMP,
          },
        },
      }),
    ).toBe(false);
    expect(canWarmAccount({ ...account, quota: { models: {}, isForbidden: true } })).toBe(false);
    expect(canWarmAccount({ ...account, quota: { models: {}, is_forbidden: true } })).toBe(false);
  });

  it('excludes manually disabled and validation-blocked accounts before project lookup', () => {
    const disabled = makeAccount('off', 'Gemini', 'weekly');
    disabled.proxy_enabled = false;
    const blocked = makeAccount('verify', 'Gemini', 'weekly');
    blocked.status_reason = 'validation_required';
    const stopped = makeAccount('service', 'Gemini', 'weekly');
    stopped.status_reason = 'service_disabled';
    expect(
      selectWeeklyWarmupCandidates(
        [disabled, blocked, stopped],
        CONFIG,
        emptyHistory,
        RESET_TIMESTAMP,
      ),
    ).toEqual([]);
  });

  it('skips unknown model catalogs and honors explicit quota-group membership', () => {
    const unknown = makeAccount('unknown', 'Gemini Models', 'weekly');
    unknown.quota!.models = {};
    const excluded = makeAccount('excluded', 'Gemini Models', 'weekly');
    excluded.quota!.quota_groups![0].model_ids = ['gemini-3.1-pro-high'];
    expect(
      selectWeeklyWarmupCandidates([unknown, excluded], CONFIG, emptyHistory, RESET_TIMESTAMP),
    ).toEqual([]);
    const supported = makeAccount('supported', 'Gemini Models', 'weekly');
    supported.quota!.quota_groups![0].model_ids = ['gemini-3-flash-agent'];
    supported.quota!.models = {
      'models/GEMINI-3-FLASH-AGENT': { percentage: 100, resetTime: RESET_TIME },
    };
    expect(
      selectWeeklyWarmupCandidates([supported], CONFIG, emptyHistory, RESET_TIMESTAMP).map(
        (candidate) => candidate.availableModels,
      ),
    ).toEqual([['gemini-3-flash-agent']]);
  });

  it('rejects forbidden accounts, invalid calendar dates and stale cycles', () => {
    const forbidden = makeAccount('forbidden', 'Claude', '3p-weekly');
    forbidden.quota!.is_forbidden = true;
    const invalid = makeAccount('invalid', 'Gemini', 'weekly', '2026-02-30T00:00:00Z');
    const stale = makeAccount('stale', 'Gemini', 'weekly', '2026-07-01T00:00:00Z');
    expect(
      selectWeeklyWarmupCandidates(
        [forbidden, invalid, stale],
        CONFIG,
        emptyHistory,
        RESET_TIMESTAMP,
      ),
    ).toEqual([]);
  });

  it('deduplicates the same bucket and canonicalizes equivalent reset timestamps', () => {
    const account = makeAccount('same', 'Gemini', 'weekly');
    account.quota!.quota_groups!.push(structuredClone(account.quota!.quota_groups![0]));
    const first = selectWeeklyWarmupCandidates([account], CONFIG, emptyHistory, RESET_TIMESTAMP);
    expect(first).toHaveLength(1);
    account.quota!.quota_groups![0].buckets[0].reset_time = '2026-09-01T08:00:00+08:00';
    expect(
      selectWeeklyWarmupCandidates(
        [account],
        CONFIG,
        { version: 1, entries: { [first[0].historyKey]: RESET_TIMESTAMP } },
        RESET_TIMESTAMP,
      ),
    ).toEqual([]);
  });

  it('does not warm before the provider reset timestamp', () => {
    expect(
      selectWeeklyWarmupCandidates(
        [makeAccount('account-before-reset', 'Claude Models', 'claude-weekly')],
        CONFIG,
        emptyHistory,
        RESET_TIMESTAMP - 1,
      ),
    ).toEqual([]);
  });

  it('rejects reset timestamps without an explicit timezone', () => {
    expect(
      selectWeeklyWarmupCandidates(
        [
          makeAccount(
            'account-no-timezone',
            'Gemini Models',
            'gemini-weekly',
            '2026/09/01 00:00:00',
          ),
        ],
        CONFIG,
        emptyHistory,
        RESET_TIMESTAMP,
      ),
    ).toEqual([]);
  });

  it('selects configured groups with stable account-id history keys and representative models', () => {
    const candidates = selectWeeklyWarmupCandidates(
      [
        makeAccount('claude-account', 'Claude Models', 'claude-weekly'),
        makeAccount('gemini-account', 'Gemini Models', 'gemini-weekly'),
      ],
      CONFIG,
      emptyHistory,
      RESET_TIMESTAMP,
    );

    expect(candidates.map(({ group, model }) => ({ group, model }))).toEqual([
      { group: 'claude', model: 'claude-sonnet-4-6' },
      { group: 'gemini', model: 'gemini-3-flash' },
    ]);
    expect(candidates[0].historyKey).toContain('claude-account');
    expect(candidates[0].historyKey).not.toContain('example.com');
  });

  it('warms a dedicated model-family group only when the representative model belongs to it', () => {
    const account = makeAccount('pro-account', 'Gemini Models', 'gemini-weekly');
    account.quota!.models['claude-sonnet-4-6-thinking'] = {
      percentage: 100,
      resetTime: RESET_TIME,
    };
    const dedicatedGroup = (displayName: string, bucketId: string) => ({
      display_name: displayName,
      buckets: [
        {
          bucket_id: bucketId,
          window: 'weekly',
          remaining_fraction: 1,
          reset_time: RESET_TIME,
        },
      ],
    });
    account.quota!.quota_groups!.push(
      dedicatedGroup('Gemini 4 Argon', 'gemini-argon-wtu-weekly'),
      dedicatedGroup('Claude Opus 4.6', 'claude-opus-weekly'),
      dedicatedGroup('Claude Sonnet 4.6', 'claude-sonnet-weekly'),
    );

    expect(
      selectWeeklyWarmupCandidates([account], CONFIG, emptyHistory, RESET_TIMESTAMP).map(
        ({ bucketId, group, model }) => ({ bucketId, group, model }),
      ),
    ).toEqual([
      { bucketId: 'gemini-weekly', group: 'gemini', model: 'gemini-3-flash' },
      { bucketId: 'claude-sonnet-weekly', group: 'claude', model: 'claude-sonnet-4-6' },
    ]);
  });

  it('respects the enabled group list, account status, quota threshold, and existing history', () => {
    const claude = makeAccount('claude-account', 'Claude Models', 'claude-weekly');
    const gemini = makeAccount('gemini-account', 'Gemini Models', 'gemini-weekly');
    const blocked = makeAccount('blocked-account', 'Gemini Models', 'blocked-weekly');
    blocked.status = 'rate_limited';
    gemini.quota!.quota_groups![0].buckets[0].remaining_fraction = 0.998;

    const firstCandidate = selectWeeklyWarmupCandidates(
      [claude],
      CONFIG,
      emptyHistory,
      RESET_TIMESTAMP,
    )[0];
    const history = {
      version: 1 as const,
      entries: { [firstCandidate.historyKey]: RESET_TIMESTAMP },
    };

    expect(
      selectWeeklyWarmupCandidates(
        [claude, gemini, blocked],
        { enabled: true, groups: ['claude'] },
        history,
        RESET_TIMESTAMP,
      ),
    ).toEqual([]);
  });
});

describe('WeeklyWarmupService.run', () => {
  let storedConfig: WeeklyWarmupConfig;
  let storedHistory: WeeklyWarmupHistory;

  beforeEach(() => {
    vi.clearAllMocks();
    storedAccounts.clear();
    vi.mocked(CloudAccountRepo.getAccount).mockImplementation(async (id) => {
      const value = storedAccounts.get(id);
      return value ? structuredClone(value) : undefined;
    });
    vi.mocked(CloudAccountRepo.updateToken).mockImplementation(async (id, token, guard) => {
      guard?.(storedAccounts.get(id));
      const value = storedAccounts.get(id);
      if (value) {
        value.token = structuredClone(token);
      }
    });
    WeeklyWarmupService.resetStateForTesting();
    storedConfig = { ...CONFIG };
    storedHistory = { version: 1, entries: {} };
    vi.mocked(CloudAccountSettingsStore.readSetting).mockImplementation((key: string) => {
      if (key === 'weekly_warmup_config') {
        return storedConfig as never;
      }
      if (key === 'weekly_warmup_history') {
        return storedHistory as never;
      }
      return undefined;
    });
    vi.mocked(CloudAccountSettingsStore.setSetting).mockImplementation((key, value) => {
      if (key === 'weekly_warmup_config') {
        storedConfig = value as WeeklyWarmupConfig;
      }
      if (key === 'weekly_warmup_history') {
        storedHistory = structuredClone(value) as WeeklyWarmupHistory;
      }
    });
  });

  it('rechecks an account disabled after batch selection before sending another generation', async () => {
    const first = makeAccount('a', 'Gemini', 'weekly');
    const next = makeAccount('b', 'Gemini', 'weekly');
    const warmup = vi.fn(async () => {
      storedAccounts.set('b', { ...next, proxy_enabled: false });
    });
    const warmed = await WeeklyWarmupService.run(
      [first, next],
      { warmup },
      {
        now: RESET_TIMESTAMP,
        wait: async () => {},
      },
    );
    expect(warmed).toEqual(['a']);
    expect(warmup).toHaveBeenCalledOnce();
    expect(Object.keys(storedHistory.entries)).toHaveLength(1);
  });

  it('fails closed on corrupt history and never treats it as a first run', async () => {
    vi.mocked(CloudAccountSettingsStore.readSetting).mockImplementation((key) =>
      key === 'weekly_warmup_config' ? CONFIG : { version: 99, entries: {} },
    );
    const warmup = vi.fn().mockResolvedValue(undefined);
    expect(
      await WeeklyWarmupService.run(
        [makeAccount('a', 'Gemini', 'weekly')],
        { warmup },
        { now: RESET_TIMESTAMP },
      ),
    ).toEqual([]);
    expect(warmup).not.toHaveBeenCalled();
    expect(WeeklyWarmupService.isEnabled()).toBe(false);
  });

  it('stops after a success cannot be persisted, preventing another request in this process', async () => {
    vi.mocked(CloudAccountSettingsStore.setSetting).mockImplementation(() => {
      throw new Error('database unavailable');
    });
    const accounts = [
      makeAccount('a', 'Gemini', 'weekly'),
      makeAccount('b', 'Claude', '3p-weekly'),
    ];
    const warmup = vi.fn().mockResolvedValue(undefined);
    expect(await WeeklyWarmupService.run(accounts, { warmup }, { now: RESET_TIMESTAMP })).toEqual([
      'a',
    ]);
    expect(await WeeklyWarmupService.run(accounts, { warmup }, { now: RESET_TIMESTAMP })).toEqual(
      [],
    );
    expect(warmup).toHaveBeenCalledTimes(1);
  });

  it('serializes overlapping runs and rechecks history before the queued run', async () => {
    const entered = Promise.withResolvers<void>();
    let release: () => void = () => undefined;
    const warmup = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
          entered.resolve();
        }),
    );
    const accounts = [makeAccount('a', 'Gemini', 'weekly')];
    const first = WeeklyWarmupService.run(accounts, { warmup }, { now: RESET_TIMESTAMP });
    const second = WeeklyWarmupService.run(accounts, { warmup }, { now: RESET_TIMESTAMP });
    await entered.promise;
    expect(warmup).toHaveBeenCalledTimes(1);
    release();
    expect(await Promise.all([first, second])).toEqual([['a'], []]);
    expect(warmup).toHaveBeenCalledTimes(1);
  });

  it('does not record a warmup that is disabled while its request is in flight', async () => {
    const warmup = vi.fn(async () => {
      WeeklyWarmupService.setConfig({ enabled: false, groups: ['gemini'] });
    });
    const accounts = [makeAccount('a', 'Gemini', 'weekly'), makeAccount('b', 'Gemini', 'weekly')];
    expect(
      await WeeklyWarmupService.run(accounts, { warmup }, { now: RESET_TIMESTAMP, wait: vi.fn() }),
    ).toEqual([]);
    expect(warmup).toHaveBeenCalledTimes(1);
    expect(storedHistory.entries).toEqual({});
  });

  it('does not persist a project ID if cancelled during project lookup', async () => {
    const account = makeAccount('pending-project', 'Gemini', 'weekly');
    delete account.token.project_id;
    let releaseProject: (projectId: string) => void = () => {};
    vi.mocked(GoogleAPIService.fetchProjectId).mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseProject = resolve;
        }),
    );
    const warmup = vi.fn(async () => {});

    const task = WeeklyWarmupService.run([account], { warmup }, { now: RESET_TIMESTAMP });
    await vi.waitFor(() => expect(GoogleAPIService.fetchProjectId).toHaveBeenCalledOnce());
    WeeklyWarmupService.cancel();
    releaseProject('late-project');

    expect(await task).toEqual([]);
    expect(account.token.project_id).toBeUndefined();
    expect(CloudAccountRepo.updateToken).not.toHaveBeenCalled();
    expect(warmup).not.toHaveBeenCalled();
  });

  it('does not persist history if cancelled while the executor is pending', async () => {
    let releaseWarmup: () => void = () => {};
    const warmup = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseWarmup = resolve;
        }),
    );

    const task = WeeklyWarmupService.run(
      [makeAccount('pending-warmup', 'Gemini', 'weekly')],
      { warmup },
      { now: RESET_TIMESTAMP },
    );
    await vi.waitFor(() => expect(warmup).toHaveBeenCalledOnce());
    WeeklyWarmupService.cancel();
    releaseWarmup();

    expect(await task).toEqual([]);
    expect(storedHistory.entries).toEqual({});
    expect(CloudAccountSettingsStore.setSetting).not.toHaveBeenCalledWith(
      'weekly_warmup_history',
      expect.anything(),
    );
  });

  it('accepts legacy timestamp-string history without repeating an already successful cycle', async () => {
    const account = makeAccount('a', 'Gemini', 'weekly');
    storedHistory.entries[JSON.stringify(['a', 'weekly', 'weekly', '2026-09-01T08:00:00+08:00'])] =
      RESET_TIMESTAMP;
    const warmup = vi.fn();
    expect(await WeeklyWarmupService.run([account], { warmup }, { now: RESET_TIMESTAMP })).toEqual(
      [],
    );
    expect(warmup).not.toHaveBeenCalled();
  });

  it.each([null, 'hydrated-project'])(
    'handles missing project context resolved as %s without inventing an ID',
    async (projectId) => {
      const account = makeAccount('missing-project', 'Gemini', 'weekly');
      delete account.token.project_id;
      vi.mocked(GoogleAPIService.fetchProjectId).mockResolvedValue(projectId);
      const warmup = vi.fn().mockResolvedValue(undefined);
      const warmed = await WeeklyWarmupService.run([account], { warmup }, { now: RESET_TIMESTAMP });
      expect(GoogleAPIService.fetchProjectId).toHaveBeenCalledWith(
        account.token.access_token,
        undefined,
      );
      if (projectId === null) {
        expect(warmed).toEqual([]);
        expect(warmup).not.toHaveBeenCalled();
      } else {
        expect(warmed).toEqual([account.id]);
        expect(CloudAccountRepo.updateToken).toHaveBeenCalledWith(
          account.id,
          {
            ...account.token,
            project_id: projectId,
          },
          expect.any(Function),
        );
        expect(warmup).toHaveBeenCalledExactlyOnceWith({
          accessToken: account.token.access_token,
          model: 'gemini-3-flash',
          availableModels: ['gemini-3-flash-agent'],
          projectId,
          upstreamProxyUrl: undefined,
          signal: expect.any(AbortSignal),
        });
      }
    },
  );

  it('runs serially, records only successes, and retries failures on the next run', async () => {
    const accounts = [
      makeAccount('first-account', 'Claude Models', 'claude-weekly'),
      makeAccount('second-account', 'Gemini Models', 'gemini-weekly'),
    ];
    const warmup = vi
      .fn<WeeklyWarmupExecutor['warmup']>()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValue(undefined);
    const wait = vi.fn(async () => undefined);

    const warmed = await WeeklyWarmupService.run(
      accounts,
      { warmup },
      {
        now: RESET_TIMESTAMP,
        wait,
      },
    );

    expect(warmup).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledExactlyOnceWith(2000);
    expect(warmed).toEqual(['second-account']);
    expect(Object.keys(storedHistory.entries)).toHaveLength(1);
    expect(Object.keys(storedHistory.entries)[0]).toContain('second-account');

    warmup.mockClear();
    await WeeklyWarmupService.run(accounts, { warmup }, { now: RESET_TIMESTAMP, wait });
    expect(warmup).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ accessToken: 'token-first-account' }),
    );
  });
});
