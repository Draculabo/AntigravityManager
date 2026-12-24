import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUOTA_GROUP_VISIBILITY,
  getDetailedQuotaLimit,
  getVisibleAccountQuota,
  readQuotaGroupVisibility,
  saveQuotaGroupVisibility,
} from '@/modules/cloud-account/utils/quota-group-visibility';
import type { CloudQuotaData } from '@/modules/cloud-account/types';

const quota: CloudQuotaData = {
  official_model_ids: ['gemini-3-pro', 'claude-sonnet'],
  models: {
    'gemini-3-pro': { percentage: 90, resetTime: '' },
    'claude-sonnet': { percentage: 80, resetTime: '' },
    'unknown-model': { percentage: 70, resetTime: '' },
  },
  quota_groups: ['Gemini', 'Claude', 'Unknown'].map((family) => ({
    display_name: `${family} Models`,
    buckets: ['5h', 'weekly'].map((window) => ({
      bucket_id: `${family.toLowerCase()}-${window}`,
      window,
      remaining_fraction: 0.8,
      reset_time: '',
    })),
  })),
};
describe('quota group display preferences', () => {
  it('inherits a missing group reset from its model snapshot', () => {
    const resetTime = '2099-01-01T05:00:00Z';
    const result = getVisibleAccountQuota(
      {
        official_model_ids: ['claude-sonnet'],
        models: { 'claude-sonnet': { percentage: 100, resetTime } },
        quota_groups: [
          {
            display_name: 'Claude and GPT models',
            model_ids: ['claude-sonnet'],
            buckets: [
              {
                bucket_id: 'claude-5h',
                window: '5h',
                remaining_fraction: 1,
                reset_time: '',
              },
            ],
          },
        ],
      },
      {},
      DEFAULT_QUOTA_GROUP_VISIBILITY,
      Date.parse('2098-12-31T00:00:00Z'),
    );

    expect(result.groups[0]?.buckets[0]?.reset_time).toBe(resetTime);
  });

  it('keeps hidden weekly limits scoped to the correct group when labels repeat', () => {
    const five = { bucket_id: 'second', window: '5h', remaining_fraction: 0.7, reset_time: '' };
    const weekly = {
      ...five,
      bucket_id: 'weekly',
      window: 'weekly',
      remaining_fraction: 0,
      reset_time: '2099-01-07T00:00:00Z',
    };
    const first = { display_name: 'Gemini', buckets: [weekly] };
    const second = { display_name: 'Gemini', buckets: [five] };
    expect(getDetailedQuotaLimit(five, second, [first, second], 0)).toBe(five);
    const secondWithWeekly = { ...second, buckets: [five, weekly] };
    expect(getDetailedQuotaLimit(five, secondWithWeekly, [secondWithWeekly], 0)).toBe(weekly);
  });

  it('keeps the group balance until the weekly window is exhausted', () => {
    const five = {
      bucket_id: 'gemini-5h',
      window: '5h',
      remaining_fraction: 0.8,
      reset_time: '2099-01-01',
    };
    const weekly = {
      bucket_id: 'gemini-weekly',
      window: 'weekly',
      remaining_fraction: 0.3,
      reset_time: '2099-01-07',
    };
    const group = { display_name: 'Gemini', buckets: [five, weekly] };
    expect(getDetailedQuotaLimit(five, group, undefined, 0)).toBe(five);
    weekly.remaining_fraction = 0.015;
    expect(getDetailedQuotaLimit(five, group, undefined, 0)).toBe(weekly);
    expect(getDetailedQuotaLimit(five, group, undefined, Date.parse(weekly.reset_time))).toBe(five);
  });

  it('uses eligible model balances for free accounts without a summary', () => {
    const models = {
      'gemini-3-pro': { percentage: 65, resetTime: '2099-01-07' },
      'gemini-internal': { percentage: 0, resetTime: '' },
      'claude-sonnet': { percentage: 50, resetTime: '' },
    };
    const data = {
      models,
      subscription_tier: 'free',
      official_model_ids: ['gemini-3-pro', 'gemini-internal'],
    };
    const view = getVisibleAccountQuota(data, {}, DEFAULT_QUOTA_GROUP_VISIBILITY, 0);
    expect(view.models).toEqual({});
    expect(view.fiveHourHidden).toBe(true);
    expect(view.weeklyItems).toMatchObject([
      { groupName: 'Gemini', percentage: 65, resetTime: '2099-01-07' },
    ]);
    expect(
      getVisibleAccountQuota(
        data,
        {},
        { ...DEFAULT_QUOTA_GROUP_VISIBILITY, weekly: { gemini: false, claude: true } },
        0,
      ).weeklyItems,
    ).toEqual([]);
  });

  it('shows both enterprise windows without requiring personal quota buckets', () => {
    const result = getVisibleAccountQuota(
      {
        subscription_tier: 'enterprise',
        models: { 'gemini-3-pro': { percentage: 0, resetTime: '' } },
        official_model_ids: ['gemini-3-pro'],
      },
      {},
      DEFAULT_QUOTA_GROUP_VISIBILITY,
    );
    expect(result.models['gemini-3-pro']).toMatchObject({ percentage: 100, resetTime: '' });
    expect(result.weeklyItems).toMatchObject([{ percentage: 100, resetTime: '' }]);
  });

  it.each(['2020-01-01', 'invalid'])(
    'ignores an obsolete model override with reset %s',
    (resetTime) => {
      const data = { ...quota, models: { 'gemini-3-pro': { percentage: 0, resetTime } } };
      expect(
        getVisibleAccountQuota(data, {}, DEFAULT_QUOTA_GROUP_VISIBILITY, Date.parse('2026-01-01'))
          .models['gemini-3-pro'],
      ).toMatchObject({ percentage: 80 });
    },
  );

  it('caps a five-hour model row at a lower active weekly quota', () => {
    const limited: CloudQuotaData = {
      official_model_ids: ['gemini-3-pro'],
      models: { 'gemini-3-pro': { percentage: 80, resetTime: '2099-01-01T00:00:00Z' } },
      quota_groups: [
        {
          display_name: 'Gemini Models',
          buckets: [
            {
              bucket_id: 'gemini-5h',
              window: '5h',
              remaining_fraction: 0.8,
              reset_time: '2099-01-01T00:00:00Z',
            },
            {
              bucket_id: 'gemini-weekly',
              window: 'weekly',
              remaining_fraction: 0.3,
              reset_time: '2099-01-07T00:00:00Z',
            },
          ],
        },
      ],
    };
    expect(
      getVisibleAccountQuota(limited, {}, DEFAULT_QUOTA_GROUP_VISIBILITY, Date.parse('2098-12-31'))
        .models['gemini-3-pro'],
    ).toMatchObject({ percentage: 30, resetTime: '2099-01-07T00:00:00Z' });
  });

  it('shows only weekly buckets for free accounts', () => {
    const result = getVisibleAccountQuota(
      {
        subscription_tier: 'free',
        models: { 'gemini-3-pro': { percentage: 80, resetTime: '2099-01-01T00:00:00Z' } },
        quota_groups: [
          {
            display_name: 'Gemini Models',
            buckets: [
              {
                bucket_id: 'gemini-5h',
                window: '5h',
                remaining_fraction: 0.8,
                reset_time: '2099-01-01T00:00:00Z',
              },
              {
                bucket_id: 'gemini-weekly',
                window: 'weekly',
                remaining_fraction: 0.6,
                reset_time: '2099-01-07T00:00:00Z',
              },
            ],
          },
        ],
      },
      {},
      DEFAULT_QUOTA_GROUP_VISIBILITY,
    );
    expect(result.models).toEqual({});
    expect(result.groups[0]?.buckets.map((bucket) => bucket.window)).toEqual(['weekly']);
  });

  it('uses reset distance only when the provider supplies no grouping', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const models = {
      'gemini-3-pro': { percentage: 40, resetTime: '2026-12-01T06:00:00Z' },
      'claude-sonnet': { percentage: 75, resetTime: '2026-12-02T00:00:00Z' },
    };
    const view = getVisibleAccountQuota(
      { models, official_model_ids: Object.keys(models) },
      {},
      DEFAULT_QUOTA_GROUP_VISIBILITY,
      now,
    );
    expect(Object.keys(view.models)).toEqual(['gemini-3-pro']);
    expect(view.weeklyItems).toMatchObject([{ groupName: 'Claude & GPT', percentage: 75 }]);
  });

  it('shows enterprise quota buckets at full availability', () => {
    const result = getVisibleAccountQuota(
      {
        subscription_tier: 'enterprise',
        models: { 'gemini-3-pro': { percentage: 20, resetTime: '2099-01-01T00:00:00Z' } },
        quota_groups: [
          {
            display_name: 'Gemini Models',
            buckets: [
              {
                bucket_id: 'gemini-5h',
                window: '5h',
                remaining_fraction: 0.2,
                reset_time: '2099-01-01T00:00:00Z',
              },
              {
                bucket_id: 'gemini-weekly',
                window: 'weekly',
                remaining_fraction: 0.1,
                reset_time: '2099-01-07T00:00:00Z',
              },
            ],
          },
        ],
      },
      {},
      DEFAULT_QUOTA_GROUP_VISIBILITY,
    );
    expect(result.models['gemini-3-pro']).toMatchObject({ percentage: 100, resetTime: '' });
    expect(result.groups[0]?.buckets.every((bucket) => bucket.remaining_fraction === 1)).toBe(true);
  });

  it('hides internal and experimental model rows while keeping normal model rows', () => {
    const result = getVisibleAccountQuota(
      {
        models: {
          'gemini-3-pro': { percentage: 80, resetTime: '' },
          'gemini-flash-worker-agy': { percentage: 90, resetTime: '' },
          'gemini-3-pro-exp': { percentage: 70, resetTime: '' },
          chat_internal_model: { percentage: 60, resetTime: '' },
        },
      },
      {},
      DEFAULT_QUOTA_GROUP_VISIBILITY,
    );
    expect(Object.keys(result.models)).toEqual(['gemini-3-pro']);
  });

  it('keeps model balances for older snapshots without a catalog or summary', () => {
    const models = { 'claude-sonnet': { percentage: 65, resetTime: '' } };
    expect(getVisibleAccountQuota({ models }, {}, DEFAULT_QUOTA_GROUP_VISIBILITY).models).toEqual(
      models,
    );
  });

  it('hides GPT variants with Claude while retaining mixed and unknown limits', () => {
    const info = { percentage: 70, resetTime: '' };
    const result = getVisibleAccountQuota(
      {
        models: { 'gpt-oss-120b': info, 'claude-sonnet': info, 'gemini-gpt': info, mygpt: info },
      },
      {},
      { ...DEFAULT_QUOTA_GROUP_VISIBILITY, fiveHour: { gemini: true, claude: false } },
    );
    expect(result.models).toEqual({ 'gemini-gpt': info, mygpt: info });
    expect(result.providerModels).toEqual(result.models);
  });

  it('keeps five-hour and weekly controls independent without mutating the quota snapshot', () => {
    const snapshot = structuredClone(quota);
    const result = getVisibleAccountQuota(
      quota,
      {},
      { fiveHour: { gemini: false, claude: true }, weekly: { gemini: true, claude: false } },
    );
    expect(result.models).toEqual({ 'claude-sonnet': { percentage: 80, resetTime: '' } });
    expect(
      result.groups.map((group) => [
        group.display_name,
        group.buckets.map((bucket) => bucket.window),
      ]),
    ).toEqual([
      ['Gemini Models', ['weekly']],
      ['Claude Models', ['5h']],
      ['Unknown Models', ['5h', 'weekly']],
    ]);
    expect(result.weeklyItems.map((item) => item.groupName)).toEqual(['Gemini', 'Unknown']);
    expect(quota).toEqual(snapshot);
  });
  it('uses the binding weekly window for listed models and keeps unlisted rows private', () => {
    const next: CloudQuotaData = {
      official_model_ids: ['models/gemini-3.8-flash-low'],
      models: {
        'gemini-3.8-flash-low': { percentage: 100, resetTime: '2099-01-01T10:31:00Z' },
        'gemini-4-argon-low': { percentage: 100, resetTime: '2099-01-01T10:31:00Z' },
      },
      quota_groups: [
        {
          display_name: 'Gemini Models',
          buckets: [
            {
              bucket_id: 'gemini-5h',
              window: '5h',
              remaining_fraction: 0.089,
              reset_time: '2099-01-01T07:33:00Z',
            },
            {
              bucket_id: 'gemini-weekly',
              window: 'weekly',
              remaining_fraction: 0.006,
              reset_time: '2099-01-07T09:10:00Z',
            },
          ],
        },
        {
          display_name: 'Gemini 4 Argon',
          buckets: [
            {
              bucket_id: 'gemini-argon-weekly',
              window: 'weekly',
              remaining_fraction: 0,
              reset_time: '2099-01-06T09:10:00Z',
            },
          ],
        },
        {
          display_name: 'Gemini 4 Neon',
          buckets: [
            {
              bucket_id: 'gemini-neon-weekly',
              window: 'weekly',
              remaining_fraction: 0,
              reset_time: '2099-01-06T09:10:00Z',
            },
          ],
        },
        {
          display_name: 'Third-party Models',
          buckets: [
            {
              bucket_id: '3p-weekly',
              window: 'weekly',
              remaining_fraction: 1,
              reset_time: '2099-01-07T09:10:00Z',
            },
          ],
        },
      ],
    };
    const visibility = {
      ...DEFAULT_QUOTA_GROUP_VISIBILITY,
      weekly: { gemini: false, claude: true },
    };
    const result = getVisibleAccountQuota(next, {}, visibility);
    expect(result.models).toEqual({
      'gemini-3.8-flash': {
        display_name: 'Gemini 3.8 Flash',
        percentage: 0,
        resetTime: '2099-01-07T09:10:00Z',
      },
    });
    expect(result.weeklyItems).toEqual([]);
    expect(result.accountGroups.map((group) => group.display_name)).toEqual(['Gemini Models']);
    expect(
      getVisibleAccountQuota(next, {}, DEFAULT_QUOTA_GROUP_VISIBILITY).weeklyItems.map(
        (item) => item.percentage,
      ),
    ).toEqual([0.6]);
    const reset = Date.parse('2099-01-07T09:10:00Z');
    expect(
      getVisibleAccountQuota(next, {}, visibility, reset).models['gemini-3.8-flash']?.percentage,
    ).toBe(8.9);
    const atThreshold: CloudQuotaData = {
      ...next,
      quota_groups: next.quota_groups?.map((group) => ({
        ...group,
        buckets: group.buckets.map((bucket) =>
          bucket.bucket_id === 'gemini-weekly' ? { ...bucket, remaining_fraction: 0.015 } : bucket,
        ),
      })),
    };
    expect(
      getVisibleAccountQuota(atThreshold, {}, visibility).models['gemini-3.8-flash'],
    ).toMatchObject({ percentage: 0, resetTime: '2099-01-07T09:10:00Z' });
    const modelReset = '2099-01-08T10:31:00Z';
    const depleted = getVisibleAccountQuota(
      {
        ...next,
        models: { 'gemini-3.8-flash-low': { percentage: 0, resetTime: modelReset } },
      },
      {},
      visibility,
      reset,
    );
    expect(depleted.models['gemini-3.8-flash']).toEqual({
      display_name: 'Gemini 3.8 Flash',
      percentage: 0,
      resetTime: modelReset,
    });
    expect(
      getVisibleAccountQuota({ ...next, official_model_ids: [] }, {}, visibility).models,
    ).toEqual({});
    expect(
      getVisibleAccountQuota({ ...next, quota_groups: undefined }, {}, visibility).models,
    ).toEqual({});
  });
  it('recognizes third-party bucket ids even when the group name is generic', () => {
    const result = getVisibleAccountQuota(
      {
        models: {},
        quota_groups: [
          {
            display_name: 'Models',
            buckets: [
              { bucket_id: '3p_weekly', window: 'weekly', remaining_fraction: 1, reset_time: '' },
            ],
          },
        ],
      },
      {},
      { ...DEFAULT_QUOTA_GROUP_VISIBILITY, weekly: { gemini: true, claude: false } },
    );
    expect(result.weeklyItems).toEqual([]);
    expect(result.weeklyHidden).toBe(true);
  });
  it('preserves unknown limits and actual missing-data states when both families are hidden', () => {
    const hidden = {
      fiveHour: { gemini: false, claude: false },
      weekly: { gemini: false, claude: false },
    };
    expect(
      getVisibleAccountQuota(quota, {}, hidden).weeklyItems.map((item) => item.groupName),
    ).toEqual(['Unknown']);
    expect(getVisibleAccountQuota(undefined, {}, hidden)).toEqual({
      models: {},
      providerModels: {},
      groups: [],
      accountGroups: [],
      cycleGroups: [],
      estimatedCycles: false,
      weeklyItems: [],
      fiveHourHidden: false,
      weeklyHidden: false,
    });
  });
  it('round-trips all four settings and defaults to showing every group', () => {
    const storage = new Map<string, string>();
    const getter = () => ({
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    });
    const preference = {
      fiveHour: { gemini: false, claude: true },
      weekly: { gemini: true, claude: false },
    };
    expect(readQuotaGroupVisibility(getter)).toEqual(DEFAULT_QUOTA_GROUP_VISIBILITY);
    saveQuotaGroupVisibility(getter, preference);
    expect(readQuotaGroupVisibility(getter)).toEqual(preference);
    expect(readQuotaGroupVisibility(() => ({ ...getter(), getItem: () => '{broken' }))).toEqual(
      DEFAULT_QUOTA_GROUP_VISIBILITY,
    );
    expect(
      readQuotaGroupVisibility(() => ({
        ...getter(),
        getItem: () => '{"fiveHour":{"gemini":"false"}}',
      })),
    ).toEqual(DEFAULT_QUOTA_GROUP_VISIBILITY);
    const unavailable = () => {
      throw new Error('Storage unavailable');
    };
    expect(readQuotaGroupVisibility(unavailable)).toEqual(DEFAULT_QUOTA_GROUP_VISIBILITY);
    expect(() => saveQuotaGroupVisibility(unavailable, preference)).not.toThrow();
  });
});

describe('account window attribution', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const group = (display_name: string, remaining_fraction: number) => ({
    display_name,
    buckets: [
      {
        bucket_id: display_name + '-5h',
        window: '5h',
        remaining_fraction,
        reset_time: '2026-12-01T02:00:00Z',
      },
    ],
  });
  const show = (data: CloudQuotaData) =>
    getVisibleAccountQuota(data, {}, DEFAULT_QUOTA_GROUP_VISIBILITY, now);
  it('selects the lowest provider window without losing its reset or merging flagship balances', () => {
    const result = show({
      models: {},
      quota_groups: [
        group('Gemini Models', 0.8),
        group('Gemini Flash', 0.4),
        group('Gemini 4 Carbon', 0.7),
      ],
    });
    expect(result.groups.flatMap((g) => g.buckets.map((b) => b.remaining_fraction))).toEqual([
      0.4, 0.7,
    ]);
    expect(result.accountGroups).toHaveLength(3);
  });
  it('estimates local usage only for a matching model reset and a single weekly group', () => {
    const resetTime = '2026-12-03T00:00:00Z';
    const models = {
      'gemini-3-pro': { percentage: 40, resetTime },
      'gemini-3.8-flash': { percentage: 90, resetTime: '' },
    };
    const weekly = {
      display_name: 'Gemini Models',
      buckets: [
        {
          bucket_id: 'gemini-weekly',
          window: 'weekly',
          remaining_fraction: 0.4,
          reset_time: resetTime,
        },
      ],
    };
    const result = show({ models, quota_groups: [weekly] });
    expect(result.cycleGroups.map((g) => g.model_ids)).toEqual([['gemini-3-pro']]);
    expect(result.estimatedCycles).toBe(true);
    expect(
      show({ models, quota_groups: [weekly, { ...weekly, display_name: 'Gemini' }] }).cycleGroups,
    ).toEqual([]);
  });
  it('separates flagship slots and maps orchestrator to Carbon', () => {
    const models = Object.fromEntries(
      ['gemini-pro-orchestrator-g1-pro', 'gemini-4-neon', 'gemini-3-pro'].map((id) => [
        id,
        { percentage: 90, resetTime: '' },
      ]),
    );
    const result = show({
      models,
      official_model_ids: Object.keys(models),
      quota_groups: [
        group('Gemini Models', 0),
        group('Gemini 4 Carbon', 0.8),
        group('Gemini 4 Argon', 0.1),
      ],
    });
    expect(result.models['gemini-pro-orchestrator-g1-pro']?.percentage).toBe(80);
    expect(result.models['gemini-4-neon']?.percentage).toBe(90);
    expect(result.models['gemini-3-pro']?.percentage).toBe(0);
    expect(result.groups.map((g) => g.display_name)).not.toContain('Gemini 4 Argon');
  });
  it('keeps explicit model ownership over a generic label', () => {
    const models = { 'gemini-4-carbon': { percentage: 90, resetTime: '' } };
    expect(
      show({
        models,
        quota_groups: [{ ...group('Gemini Models', 0.3), model_ids: Object.keys(models) }],
      }).models['gemini-4-carbon']?.percentage,
    ).toBe(30);
  });
  it('does not combine different inferred cycles in an audit query', () => {
    const models = {
      'gemini-3-pro': { percentage: 40, resetTime: '2026-12-03T00:00:00Z' },
      'gemini-3.8-flash': { percentage: 90, resetTime: '2026-12-01T02:00:00Z' },
    };
    const result = show({
      models,
      subscription_tier: 'pro',
      official_model_ids: Object.keys(models),
    });
    expect(
      result.accountGroups.find((g) => g.buckets.some((b) => b.window === 'weekly'))?.model_ids,
    ).toEqual(['gemini-3-pro']);
    expect(result.models['gemini-3.8-flash']?.percentage).toBe(90);
  });
});

it.each([
  [0.0149, 0],
  [0.015, 0],
  [0.0151, 80],
])('applies the active weekly threshold before rounding at %s', (fraction, expected) => {
  const short = {
    bucket_id: 'gemini-5h',
    window: '5h',
    remaining_fraction: 0.8,
    reset_time: '2026-12-01T02:00:00Z',
  };
  const weekly = {
    bucket_id: 'gemini-weekly',
    window: 'weekly',
    remaining_fraction: fraction,
    reset_time: '2026-12-03T00:00:00Z',
  };
  const data = {
    models: { 'gemini-3-pro': { percentage: 100, resetTime: '' } },
    quota_groups: [{ display_name: 'Gemini Models', buckets: [short, weekly] }],
  };
  const now = Date.parse('2026-12-01T00:00:00Z');
  const result = getVisibleAccountQuota(data, {}, DEFAULT_QUOTA_GROUP_VISIBILITY, now);
  expect(result.models['gemini-3-pro'].percentage).toBe(expected === 0 ? 0 : 1.51);
  expect(getDetailedQuotaLimit(short, data.quota_groups[0], undefined, now)).toBe(
    expected === 0 ? weekly : short,
  );
});
