import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { AccountTierBadge } from '@/modules/cloud-account/components/AccountTierBadge';
import { WeeklyQuotaDisplay } from '@/modules/cloud-account/components/WeeklyQuotaDisplay';
import { DetailedQuotaDisplay } from '@/modules/cloud-account/components/DetailedQuotaDisplay';
import { ManualRecommendationEvidence } from '@/modules/cloud-account/components/ManualRecommendationEvidence';
import { AccountQuotaWindowSections } from '@/modules/cloud-account/components/AccountQuotaWindowSections';
import { getManualAccountRecommendations } from '@/modules/cloud-account/utils/manual-account-recommendation';
import { selectWeeklyQuotaItems } from '@/modules/cloud-account/utils/quota-groups';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import en from '@/localization/en';
import zh from '@/localization/zh-CN';
import fr from '@/localization/fr';
import ru from '@/localization/ru';
import tr from '@/localization/tr';
import viLocale from '@/localization/vi';

const i18n = createInstance();
const now = Date.parse('2026-10-17T00:00:00Z');
const groups = [
  {
    display_name: 'Claude Models',
    buckets: [
      {
        bucket_id: '5h',
        window: '5h',
        remaining_fraction: 0.8,
        reset_time: '2026-10-17T01:00:00Z',
        observed_at: now - 1000,
      },
      {
        bucket_id: 'weekly',
        window: 'weekly',
        remaining_fraction: 0,
        reset_time: '2026-10-20T00:00:00Z',
        observed_at: now - 2000,
      },
    ],
  },
];
const account: CloudAccountView = {
  id: 'synthetic-ui',
  provider: 'google',
  email: 'ui@example.test',
  created_at: 1,
  last_used: 1,
  proxy_configured: false,
  quota: {
    models: {},
    subscription_tier: 'pro',
    subscription_status: {
      refresh_status: 'failed',
      checked_at: now,
      observed_at: now - 1000,
      observation_status: 'known',
      source: 'paid-tier-id',
    },
  },
};
function show(element: ReturnType<typeof createElement>) {
  return render(createElement(I18nextProvider, { i18n }, element));
}
beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  await i18n.init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: en }, 'zh-CN': { translation: zh } },
    interpolation: { escapeValue: false },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('account observation and restriction UI', () => {
  it('labels shared flagship models only on the Pro account that reports them', async () => {
    const info = { percentage: 55, resetTime: '' };
    const badge = (models: Record<string, typeof info>) =>
      createElement(AccountTierBadge, {
        account: { ...account, quota: { subscription_tier: 'pro', models } },
        unknownLabel: 'Unknown',
      });
    show(
      createElement(
        'div',
        null,
        badge({
          'gemini-4-carbon-xhigh': info,
          'gemini-4-neon-high': info,
          'gemini-pro-orchestrator': info,
        }),
        badge({
          'gemini-4-carbon-disabled': info,
          'gemini-4-neon_disabled': info,
          'gemini-3-flash': info,
        }),
      ),
    );
    const notes = screen.getAllByRole('note');
    expect(notes.map((note) => note.textContent)).toEqual(['Pro', 'Pro']);
    const name = 'Flagship models: Carbon, Neon, Orchestrator';
    expect(notes[0].getAttribute('aria-label')).toContain(name);
    expect(notes[1].getAttribute('aria-label')).not.toContain('Flagship');
    fireEvent.focus(notes[0]);
    expect((await screen.findByRole('tooltip')).textContent).toContain(name);
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);
  });

  it('keeps the paid label visible and makes failed-refresh details keyboard accessible', async () => {
    show(createElement(AccountTierBadge, { account, unknownLabel: 'Unknown' }));
    const note = screen.getByRole('note', { name: /Subscription refresh failed/ });
    expect(note.textContent).toBe('Pro');
    expect(note.getAttribute('tabindex')).toBe('0');
    fireEvent.focus(note);
    const tooltip = await screen.findByRole('tooltip');
    expect(within(tooltip).getByText('Source: paid subscription')).toBeTruthy();
    expect(tooltip.textContent).toContain(new Date(now - 1000).toLocaleString());
    expect(tooltip.textContent).toContain(new Date(now).toLocaleString());
  });
  it.each(['missing', 'unrecognized'] as const)(
    'explains the Free baseline for %s authority',
    (observation_status) => {
      show(
        createElement(AccountTierBadge, {
          account: {
            ...account,
            quota: {
              models: {},
              subscription_tier: 'free',
              subscription_status: {
                refresh_status: 'succeeded',
                checked_at: now,
                observation_status,
                source: 'none',
              },
            },
          },
          unknownLabel: 'Unknown',
        }),
      );
      expect(screen.getByRole('note').getAttribute('aria-label')).toContain('Free baseline');
      expect(screen.getByRole('note').getAttribute('aria-label')).toContain('Not recorded');
    },
  );
  it('does not label a legacy subscription as recently confirmed', () => {
    show(
      createElement(AccountTierBadge, {
        account: { ...account, quota: { models: {}, subscription_tier: 'pro' } },
        unknownLabel: 'Unknown',
      }),
    );
    expect(screen.getByRole('note').getAttribute('aria-label')).toContain(
      'source was not recorded',
    );
    expect(screen.getByRole('note').getAttribute('aria-label')).toContain('Not recorded');
  });
  it('does not imply a prior confirmed tier exists after a first failed lookup', () => {
    show(
      createElement(AccountTierBadge, {
        account: {
          ...account,
          quota: { models: {}, subscription_status: { refresh_status: 'failed', checked_at: now } },
        },
        unknownLabel: 'Unknown',
      }),
    );
    expect(screen.getByRole('note').getAttribute('aria-label')).toContain(
      'no previously confirmed tier is available',
    );
    expect(screen.getByRole('note').textContent).toBe('Unknown');
  });
  it('shows independent observations and explains weekly depletion despite a positive five-hour balance', () => {
    show(
      createElement(AccountQuotaWindowSections, {
        quotaWindow: 'both',
        weeklyItems: selectWeeklyQuotaItems(groups),
        hasQuotaSummary: true,
        fiveHourContent: createElement(DetailedQuotaDisplay, { groups }),
      }),
    );
    expect(screen.getByText('80%')).toBeTruthy();
    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.getByText(/Weekly window depleted/)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Quota group restrictions' })).toBeNull();
    expect(screen.getAllByText(/Last observed:/)).toHaveLength(2);
  });
  it('shows only five-hour quota in the five-hour-only view', () => {
    show(
      createElement(AccountQuotaWindowSections, {
        quotaWindow: '5h',
        weeklyItems: selectWeeklyQuotaItems(groups),
        hasQuotaSummary: true,
        fiveHourContent: createElement('span', null, '80%'),
      }),
    );
    expect(screen.getByText('80%')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Quota group restrictions' })).toBeNull();
    expect(screen.queryByText('0%')).toBeNull();
  });
  it('labels the model fallback and the recorded weekly cutoff for different recommendations', () => {
    const recommendationAccount: CloudAccountView = {
      ...account,
      status: 'active',
      quota: {
        models: {
          'gemini-3.1-pro': { percentage: 80, resetTime: groups[0].buckets[0].reset_time },
          'claude-sonnet-4-6': { percentage: 72, resetTime: groups[0].buckets[0].reset_time },
        },
        quota_groups: [
          {
            ...groups[0],
            buckets: [groups[0].buckets[0], { ...groups[0].buckets[1], remaining_fraction: 0.04 }],
          },
        ],
      },
    };
    const evidence = getManualAccountRecommendations([recommendationAccount]).get(account.id);
    show(
      createElement(
        'div',
        null,
        evidence?.map((recommendation) =>
          createElement(ManualRecommendationEvidence, {
            key: recommendation.family,
            recommendation,
          }),
        ),
      ),
    );
    expect(screen.getByText(/Gemini model quota 80%/)).toBeTruthy();
    expect(screen.queryByText(/Gemini 5-hour quota/)).toBeNull();
    expect(screen.queryByText(/Claude 5-hour quota/)).toBeNull();
    expect(
      screen.getByText('Claude weekly quota 4% is at or below the 5% recommendation cutoff.'),
    ).toBeTruthy();
    expect(screen.getByText(/Last observed:/).textContent).toContain(
      new Date(now - 2000).toLocaleString(),
    );
  });
  it('compares the two weekly proportions at the recorded observation', () => {
    const observedAt = Date.parse('2026-10-16T12:00:00Z');
    const resetTime = '2026-10-20T00:00:00Z';
    show(
      createElement(WeeklyQuotaDisplay, {
        items: selectWeeklyQuotaItems([
          {
            ...groups[0],
            buckets: [
              {
                ...groups[0].buckets[1],
                observed_at: observedAt,
                reset_time: resetTime,
                remaining_fraction: 0.3,
              },
            ],
          },
        ]),
        hasQuotaSummary: true,
      }),
    );
    expect(screen.getByText('At observation: 30% quota left · 50% of cycle left')).toBeTruthy();
  });
  it('shows a refreshed comparison before the scheduled reset', () => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const quotaRows = (observedAt: number) =>
      createElement(WeeklyQuotaDisplay, {
        items: selectWeeklyQuotaItems([
          {
            ...groups[0],
            buckets: [
              { ...groups[0].buckets[1], observed_at: observedAt, remaining_fraction: 0.3 },
            ],
          },
        ]),
        hasQuotaSummary: true,
      });
    const view = show(quotaRows(now - 2000));
    expect(screen.getByText(/30% quota left/)).toBeTruthy();
    vi.setSystemTime(now + 1000);
    view.rerender(createElement(I18nextProvider, { i18n }, quotaRows(now + 1000)));
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByText(/30% quota left/)).toBeTruthy();
    expect(screen.getByText(/Last observed:/).textContent).toContain(
      new Date(now + 1000).toLocaleString(),
    );
  });
  it.each([undefined, Date.parse('2026-10-10T00:00:00Z'), now + 1])(
    'omits weekly proportions when the observation time is unsupported (%s)',
    (observedAt) => {
      show(
        createElement(WeeklyQuotaDisplay, {
          items: selectWeeklyQuotaItems([
            { ...groups[0], buckets: [{ ...groups[0].buckets[1], observed_at: observedAt }] },
          ]),
          hasQuotaSummary: true,
        }),
      );
      expect(screen.queryByText(/of cycle left/)).toBeNull();
    },
  );
  it('distinguishes a small positive balance displayed as zero from exhaustion', () => {
    const positive = [
      { ...groups[0], buckets: [{ ...groups[0].buckets[1], remaining_fraction: 0.004 }] },
    ];
    show(
      createElement(WeeklyQuotaDisplay, {
        items: selectWeeklyQuotaItems(positive),
        hasQuotaSummary: true,
      }),
    );
    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.getByText('Small positive balance; this window is not depleted.')).toBeTruthy();
    expect(screen.queryByText(/Weekly window depleted/)).toBeNull();
  });
  it('shows the observation without a refresh prompt through compact keyboard focus', async () => {
    const expired = [
      {
        ...groups[0],
        buckets: [
          { ...groups[0].buckets[1], reset_time: '2026-10-17T00:00:00Z', observed_at: undefined },
        ],
      },
    ];
    show(
      createElement(WeeklyQuotaDisplay, {
        items: selectWeeklyQuotaItems(expired),
        hasQuotaSummary: true,
        variant: 'compact',
      }),
    );
    fireEvent.focus(screen.getByRole('progressbar'));
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toContain('Last observed: Not recorded');
    expect(tooltip.textContent).not.toContain('of cycle left');
    expect(tooltip.textContent).not.toContain('refresh is required to confirm recovery');
  });
  it('includes Chinese copy and matching evidence keys in every supported language', async () => {
    const keys = Object.keys(en['account-evidence']).sort();
    for (const resource of [zh, fr, ru, tr, viLocale]) {
      expect(Object.keys(resource['account-evidence']).sort()).toEqual(keys);
      for (const text of Object.values(resource['account-evidence'])) {
        expect(text.trim()).not.toBe('');
      }
    }
    await i18n.changeLanguage('zh-CN');
    show(createElement(AccountTierBadge, { account, unknownLabel: '未知' }));
    expect(screen.getByRole('note').getAttribute('aria-label')).toContain('正在显示此前记录');
  });
  it('clears the depletion note at the reset boundary while retaining the observed balance', () => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const depleted = [
      {
        ...groups[0],
        buckets: [{ ...groups[0].buckets[1], reset_time: new Date(now + 1000).toISOString() }],
      },
    ];
    show(
      createElement(AccountQuotaWindowSections, {
        quotaWindow: 'weekly',
        weeklyItems: selectWeeklyQuotaItems(depleted),
        hasQuotaSummary: true,
        fiveHourContent: null,
      }),
    );
    expect(screen.getByText(/Weekly window depleted/)).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByText(/Weekly window depleted/)).toBeNull();
    expect(screen.queryByText(/refresh is required to confirm recovery/)).toBeNull();
    expect(screen.getByText('0%')).toBeTruthy();
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
});
