import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CloudAccountCard,
  CompactCloudAccountCard,
} from '@/modules/cloud-account/components/CloudAccountCard';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';

const display = vi.hoisted(() => ({ grouped: false, showGeminiModel: false }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: [] }) }));
vi.mock('@/ipc/manager', () => ({ ipc: { client: {} } }));
vi.mock('@/modules/config/hooks/useAppConfig', () => ({
  useAppConfig: () => ({
    config: { model_visibility: { 'gemini-3-pro': display.showGeminiModel } },
    saveConfig: vi.fn(),
  }),
}));
vi.mock('@/modules/cloud-account/hooks/useProviderGrouping', async () => {
  const { groupModelsByProvider } = await import('@/modules/cloud-account/utils/provider-grouping');
  return {
    useProviderGrouping: () => ({
      enabled: display.grouped,
      getAccountStats: (account: CloudAccountView) =>
        groupModelsByProvider(account.quota?.models ?? {}, {}),
      isProviderCollapsed: () => false,
      toggleProviderCollapse: vi.fn(),
    }),
  };
});
vi.mock('@/modules/cloud-account/hooks/useOpenAccountValidationLink', () => ({
  useOpenAccountValidationLink: () => ({}),
}));
vi.mock('@/modules/cloud-account/components/CloudAccountProxyDialog', () => ({
  CloudAccountProxyDialog: () => null,
}));
afterEach(() => {
  cleanup();
  display.grouped = false;
  display.showGeminiModel = false;
});

const account: CloudAccountView = {
  id: 'synthetic-account',
  provider: 'google',
  email: 'test@example.com',
  name: 'Test',
  created_at: 1,
  last_used: 1,
  proxy_configured: false,
  quota: {
    official_model_ids: ['gemini-3-pro', 'claude-sonnet'],
    models: {
      'gemini-3-pro': { percentage: 90, resetTime: '' },
      'claude-sonnet': { percentage: 80, resetTime: '' },
    },
    quota_groups: ['Gemini', 'Claude'].map((family) => ({
      display_name: `${family} Models`,
      buckets: ['5h', 'weekly'].map((window) => ({
        bucket_id: `${family.toLowerCase()}-${window}`,
        window,
        display_name: `${family} ${window}`,
        remaining_fraction: 0.7,
        reset_time: '2099-01-01T00:00:00Z',
      })),
    })),
  },
};
const callbacks = {
  onRefresh: vi.fn(),
  onDelete: vi.fn(),
  onSwitch: vi.fn(),
  onManageIdentity: vi.fn(),
};

describe('account quota group visibility', () => {
  it.each([CloudAccountCard, CompactCloudAccountCard])(
    'keeps the last weekly balance and refresh warning for a free account in %o',
    (Card) => {
      const fixture: CloudAccountView = {
        ...account,
        quota: {
          subscription_tier: 'free',
          subscription_status: {
            refresh_status: 'failed',
            checked_at: 1,
            observation_status: 'missing',
          },
          models: { 'claude-sonnet': { percentage: 65, resetTime: '2099-01-07T00:00:00Z' } },
        },
      };
      const view = render(
        createElement(Card, { account: fixture, ...callbacks, quotaWindow: 'both' }),
      );
      expect(screen.getAllByText('65%')).toHaveLength(1);
      expect(screen.getByText('account-evidence.subscription-failed')).toBeTruthy();
      view.rerender(createElement(Card, { account: fixture, ...callbacks, quotaWindow: '5h' }));
      expect(screen.queryByText('65%')).toBeNull();
      expect(screen.getByText('account-evidence.subscription-failed')).toBeTruthy();
    },
  );

  it.each([CloudAccountCard, CompactCloudAccountCard])(
    'omits the credit warning when the balance meets the usage minimum in %o',
    (Card) => {
      const fixture = {
        ...account,
        quota: {
          ...account.quota!,
          ai_credits: { credits: 50, expiryDate: '', minimumForOverage: 50 },
        },
      };
      render(createElement(Card, { account: fixture, ...callbacks, quotaWindow: 'both' }));
      expect(screen.queryByText('cloud.card.ai-credits-overage-unavailable')).toBeNull();
    },
  );

  it.each([CloudAccountCard, CompactCloudAccountCard])(
    'renders the constraining window and an overage credit notice in %o',
    (Card) => {
      const fixture: CloudAccountView = {
        ...account,
        is_active_agy: true,
        quota: {
          official_model_ids: ['gemini-3.8-flash-low'],
          models: {
            'gemini-3.8-flash-low': { percentage: 100, resetTime: '2099-01-01T10:31:00Z' },
            'gemini-4-argon-low': { percentage: 100, resetTime: '2099-01-01T10:31:00Z' },
          },
          ai_credits: { credits: 12.5, expiryDate: '', minimumForOverage: 50 },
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
          ],
        },
      };
      render(createElement(Card, { account: fixture, ...callbacks, quotaWindow: 'both' }));
      expect(screen.getAllByText('0%').length).toBeGreaterThan(0);
      expect(screen.getAllByText('0.6%').length).toBeGreaterThan(0);
      expect(screen.queryByText('100%')).toBeNull();
      expect(screen.queryByText(/Argon/)).toBeNull();
      expect(screen.getByText('cloud.card.ai-credits-overage-unavailable')).toBeTruthy();
    },
  );

  it('filters provider groups without re-enabling hidden quota through the overall section', () => {
    display.grouped = true;
    display.showGeminiModel = true;
    render(
      createElement(CloudAccountCard, {
        account,
        ...callbacks,
        quotaGroupVisibility: {
          fiveHour: { gemini: false, claude: true },
          weekly: { gemini: false, claude: true },
        },
      }),
    );
    expect(screen.queryAllByText(/Gemini/)).toEqual([]);
    expect(screen.getAllByText('70%').length).toBeGreaterThan(0);
    expect(screen.getByText('Claude weekly')).toBeTruthy();
  });
  it.each([
    { name: 'card', Card: CloudAccountCard },
    { name: 'compact', Card: CompactCloudAccountCard },
  ])('can hide Gemini weekly quota independently of model visibility ($name)', ({ Card }) => {
    render(
      createElement(Card, {
        account,
        ...callbacks,
        quotaGroupVisibility: {
          fiveHour: { gemini: false, claude: true },
          weekly: { gemini: false, claude: true },
        },
      }),
    );
    expect(screen.queryByRole('progressbar', { name: 'Gemini: Gemini weekly' })).toBeNull();
    expect(screen.queryByText('Gemini weekly')).toBeNull();
    expect(screen.queryByText('Gemini 5h')).toBeNull();
    if (Card === CompactCloudAccountCard) {
      expect(screen.getByRole('progressbar', { name: 'Claude: Claude weekly' })).toBeTruthy();
    } else {
      expect(screen.getByText('Claude weekly')).toBeTruthy();
    }
  });
  it('does not report missing quota when all known groups are intentionally hidden', () => {
    render(
      createElement(CloudAccountCard, {
        account,
        ...callbacks,
        quotaGroupVisibility: {
          fiveHour: { gemini: false, claude: false },
          weekly: { gemini: false, claude: false },
        },
      }),
    );
    expect(screen.queryByText('cloud.card.noQuota')).toBeNull();
    expect(screen.queryByText('cloud.quota-window.no-weekly-quota')).toBeNull();
    expect(screen.queryByText('Claude 5h')).toBeNull();
    expect(screen.queryByText('Claude weekly')).toBeNull();
  });
  it('renders Claude quota bars in CompactCloudAccountCard even when isMinimalMode is true', () => {
    render(
      createElement(CompactCloudAccountCard, {
        account,
        ...callbacks,
        isMinimalMode: true,
      }),
    );
    expect(screen.getByText('Claude Sonnet')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Claude: Claude weekly' })).toBeTruthy();
  });

  it('renders Claude 5h quota group bar in CompactCloudAccountCard when checked and hides when unchecked', () => {
    const googleAccount: CloudAccountView = {
      ...account,
      id: 'google-account-with-group-claude',
      quota: {
        models: {
          'gemini-3.8-flash-tiered': { percentage: 100, resetTime: '2099-01-01T04:58:00Z' },
        },
        quota_groups: [
          {
            display_name: 'Claude and GPT models',
            description: 'Shared quota',
            buckets: [
              {
                bucket_id: '3p-5h',
                window: '5h',
                display_name: '5 hour',
                remaining_fraction: 1.0,
                reset_time: '2099-01-01T04:58:00Z',
              },
              {
                bucket_id: 'weekly',
                window: 'WEEKLY',
                display_name: 'Seven days',
                remaining_fraction: 1.0,
                reset_time: '2099-01-07T00:00:00Z',
              },
            ],
          },
        ],
      },
    };

    // When 5h Claude is checked
    render(
      createElement(CompactCloudAccountCard, {
        account: googleAccount,
        ...callbacks,
        isMinimalMode: true,
        quotaGroupVisibility: {
          fiveHour: { gemini: true, claude: true },
          weekly: { gemini: true, claude: true },
        },
      }),
    );

    expect(screen.getAllByText('Claude and GPT').length).toBe(2);
    expect(screen.getByRole('progressbar', { name: 'Claude and GPT' })).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Claude and GPT: Seven days' })).toBeTruthy();

    // When 5h Claude is unchecked, it hides the 5h bar while weekly remains
    cleanup();
    render(
      createElement(CompactCloudAccountCard, {
        account: googleAccount,
        ...callbacks,
        isMinimalMode: true,
        quotaGroupVisibility: {
          fiveHour: { gemini: true, claude: false },
          weekly: { gemini: true, claude: true },
        },
      }),
    );

    expect(screen.queryByRole('progressbar', { name: 'Claude and GPT' })).toBeNull();
    expect(screen.getByRole('progressbar', { name: 'Claude and GPT: Seven days' })).toBeTruthy();
    expect(screen.getAllByText('Claude and GPT').length).toBe(1);
  });
});

describe('quota window transitions', () => {
  it.each([CloudAccountCard, CompactCloudAccountCard])(
    'shows a GPT-only idle balance in %o',
    (Card) => {
      render(
        createElement(Card, {
          ...callbacks,
          quotaWindow: '5h',
          account: {
            ...account,
            quota: {
              subscription_tier: 'pro',
              official_model_ids: ['gpt-oss-120b'],
              models: { 'gpt-oss-120b': { percentage: 84, resetTime: '' } },
            },
          },
        }),
      );
      expect(screen.getAllByText('84%').length).toBeGreaterThan(0);
    },
  );
  it.each([CloudAccountCard, CompactCloudAccountCard])(
    'moves an inferred weekly balance to the short window in %o',
    (Card) => {
      vi.useFakeTimers();
      try {
        const resetTime = new Date(Date.now() + 7 * 3600000).toISOString();
        render(
          createElement(Card, {
            ...callbacks,
            quotaWindow: '5h',
            account: {
              ...account,
              quota: {
                subscription_tier: 'pro',
                official_model_ids: ['claude-sonnet'],
                models: { 'claude-sonnet': { percentage: 63, resetTime } },
              },
            },
          }),
        );
        expect(screen.queryByText('63%')).toBeNull();
        act(() => {
          vi.advanceTimersByTime(3600000);
        });
        expect(screen.getAllByText('63%').length).toBeGreaterThan(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

it.each([CloudAccountCard, CompactCloudAccountCard])(
  'keeps the capability badge and weekly label aligned with the catalog in %o',
  (Card) => {
    const id = 'gemini-4-neon';
    const quota = {
      subscription_tier: 'pro',
      models: {
        'gemini-4-carbon': { percentage: 100, resetTime: '' },
        [id]: { percentage: 60, resetTime: '' },
      },
      official_model_ids: [id],
      quota_groups: [
        {
          display_name: 'Neon',
          buckets: [
            {
              bucket_id: 'neon-weekly',
              window: 'weekly',
              remaining_fraction: 0.6,
              reset_time: '2099-12-10T01:00:00Z',
            },
          ],
        },
      ],
    };
    const view = render(
      createElement(Card, { ...callbacks, account: { ...account, quota }, quotaWindow: 'weekly' }),
    );
    expect(
      screen.getByTitle(Card === CompactCloudAccountCard ? 'Gemini 4 Neon ' + id : id).textContent,
    ).toContain('Gemini 4 Neon');
    expect(screen.getByRole('note', { name: /flagship-models/ })).toBeTruthy();
    view.rerender(
      createElement(Card, {
        ...callbacks,
        account: { ...account, quota: { ...quota, official_model_ids: [] } },
        quotaWindow: 'weekly',
      }),
    );
    expect(screen.queryByRole('note', { name: /flagship-models/ })).toBeNull();
    expect(screen.queryByText('60%')).toBeNull();
  },
);
