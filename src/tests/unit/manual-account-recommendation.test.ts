import { describe, expect, it } from 'vitest';

import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import { getManualAccountRecommendations } from '@/modules/cloud-account/utils/manual-account-recommendation';

const RESET = '2026-11-26T06:00:00Z';
const ALL_CLIENTS = ['classic', 'ide', 'agy'];
type Quota = NonNullable<CloudAccountView['quota']>;

function quotaGroup(
  displayName: string,
  window: '5h' | 'weekly',
  percentage: number,
): NonNullable<Quota['quota_groups']>[number] {
  return {
    display_name: displayName,
    buckets: [
      {
        bucket_id: `${displayName}-${window}`,
        window,
        remaining_fraction: percentage / 100,
        reset_time: RESET,
      },
    ],
  };
}

function account(
  id: string,
  modelPercentages: Record<string, number>,
  options: {
    tier?: string;
    groups?: Quota['quota_groups'];
    state?: Partial<CloudAccountView>;
  } = {},
): CloudAccountView {
  return {
    id,
    provider: 'google',
    email: `${id}@example.test`,
    created_at: 1,
    last_used: 1,
    proxy_configured: false,
    status: 'active',
    quota: {
      models: Object.fromEntries(
        Object.entries(modelPercentages).map(([model, percentage]) => [
          model,
          { percentage, resetTime: RESET },
        ]),
      ),
      subscription_tier: options.tier,
      quota_groups: options.groups,
    },
    ...options.state,
  };
}

describe('manual account recommendations', () => {
  it('ignores retired model fallbacks and pools outside the current catalog', () => {
    const candidate = account('current', {
      'gemini-3.5-flash-lite': 100,
      'gemini-3-flash': 99,
      'gemini-2.5-flash-lite': 98,
      'gemini-4-flash': 45,
    });
    const stale = account(
      'stale',
      { 'gemini-3.1-pro': 100 },
      {
        groups: [{ ...quotaGroup('Gemini', '5h', 100), model_ids: ['gemini-3.1-pro'] }],
      },
    );
    stale.quota!.official_model_ids = ['gemini-4-flash'];
    expect(getManualAccountRecommendations([stale, candidate])).toEqual(
      new Map([
        [
          'current',
          [
            {
              kind: 'recommended',
              family: 'gemini',
              balance: { source: 'model', percentage: 45 },
              targets: ALL_CLIENTS,
            },
          ],
        ],
      ]),
    );
  });

  it('ignores embedded pro substrings and image variants when choosing a fallback', () => {
    const candidate = account('fallback', {
      'gemini-preview-prototype': 99,
      'gemini-4-pro-image': 90,
      'gemini-4-flash': 45,
    });
    expect(getManualAccountRecommendations([candidate]).get('fallback')).toEqual([
      {
        kind: 'recommended',
        family: 'gemini',
        balance: { source: 'model', percentage: 45 },
        targets: ALL_CLIENTS,
      },
    ]);
  });

  it('selects the highest-scoring distinct Gemini and Claude pair for each client', () => {
    const accounts = [
      account(
        'a',
        { 'gemini-3.1-pro': 95, 'claude-sonnet-4-6': 10 },
        {
          state: { is_active_classic: true },
        },
      ),
      account(
        'b',
        { 'gemini-3.1-pro': 80, 'claude-sonnet-4-6': 90 },
        {
          state: { is_active_ide: true },
        },
      ),
      account(
        'c',
        { 'gemini-3.1-pro': 70, 'claude-sonnet-4-6': 75 },
        {
          state: { is_active_agy: true },
        },
      ),
    ];

    expect(getManualAccountRecommendations(accounts)).toEqual(
      new Map([
        [
          'a',
          [
            {
              kind: 'recommended',
              family: 'gemini',
              balance: { source: 'model', percentage: 95 },
              targets: ['ide', 'agy'],
            },
          ],
        ],
        [
          'b',
          [
            {
              kind: 'recommended',
              family: 'claude',
              balance: { source: 'model', percentage: 90 },
              targets: ['classic', 'agy'],
            },
          ],
        ],
        [
          'c',
          [
            {
              kind: 'recommended',
              family: 'gemini',
              balance: { source: 'model', percentage: 70 },
              targets: ['classic'],
            },
            {
              kind: 'recommended',
              family: 'claude',
              balance: { source: 'model', percentage: 75 },
              targets: ['ide'],
            },
          ],
        ],
      ]),
    );
  });

  it.each(['Pro', 'Plus', 'Enterprise', 'Ultra'])(
    'prioritizes %s and grouped five-hour quota once the weekly guard passes',
    (tier) => {
      const accounts = [
        account(
          'depleted',
          { 'gemini-3.1-pro': 100 },
          {
            tier: 'Ultra',
            groups: [quotaGroup('Gemini', 'weekly', 5)],
          },
        ),
        account(
          'free',
          { 'gemini-3.1-pro': 99 },
          {
            groups: [quotaGroup('Claude', '5h', 95)],
          },
        ),
        account(
          'paid',
          { 'gemini-3.8-flash': 35 },
          {
            tier,
            groups: [quotaGroup('Gemini', '5h', 20)],
          },
        ),
        account(
          'blocked',
          { 'gemini-3.1-pro': 100 },
          {
            tier: 'Ultra',
            state: {
              health: {
                validation: {
                  status: 'requires_action',
                  reason: 'VALIDATION_REQUIRED',
                  has_verification_link: false,
                },
              },
            },
          },
        ),
      ];

      expect(getManualAccountRecommendations(accounts)).toEqual(
        new Map([
          ['depleted', [{ kind: 'weekly-cutoff', family: 'gemini', percentage: 5, threshold: 5 }]],
          [
            'paid',
            [
              {
                kind: 'recommended',
                family: 'gemini',
                balance: { source: 'five-hour-pool', percentage: 20 },
                targets: ALL_CLIENTS,
              },
            ],
          ],
        ]),
      );
    },
  );

  it('uses Flash when Pro is absent and preserves an explicit zero Pro balance', () => {
    const accounts = [
      account('empty-pro', { 'gemini-3.1-pro': 0, 'gemini-3.8-flash': 100 }),
      account(
        'flash-only',
        { 'gemini-3.8-flash': 60 },
        {
          groups: [quotaGroup('Gemini 4 Argon', 'weekly', 0)],
        },
      ),
    ];

    expect(getManualAccountRecommendations(accounts)).toEqual(
      new Map([
        [
          'flash-only',
          [
            {
              kind: 'recommended',
              family: 'gemini',
              balance: { source: 'model', percentage: 60 },
              targets: ALL_CLIENTS,
            },
          ],
        ],
      ]),
    );
  });

  it('allows both model families to recommend the same account when it is the only candidate', () => {
    const accounts = [
      account(
        'only',
        { 'gemini-3.1-pro': 73, 'claude-sonnet-4-6': 42 },
        {
          state: { is_active_classic: true },
        },
      ),
    ];

    expect(getManualAccountRecommendations(accounts)).toEqual(
      new Map([
        [
          'only',
          [
            {
              kind: 'recommended',
              family: 'gemini',
              balance: { source: 'model', percentage: 73 },
              targets: ['ide', 'agy'],
            },
            {
              kind: 'recommended',
              family: 'claude',
              balance: { source: 'model', percentage: 42 },
              targets: ['ide', 'agy'],
            },
          ],
        ],
      ]),
    );
  });
});
