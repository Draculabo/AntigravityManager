// @vitest-environment happy-dom
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  WeeklyBoostPanel,
  WeeklyBoostBadge,
} from '@/modules/cloud-account/components/WeeklyBoostPanel';
import { weeklyBoostCandidates } from '@/modules/cloud-account/utils/weekly-boost';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
afterEach(cleanup);
const now = Date.now();
const resetAt = now + 3600000;
function account(id: string, remaining = 0.42, reset = resetAt): CloudAccountView {
  const date = new Date(reset).toISOString();
  return {
    id,
    provider: 'google',
    email: id + '@example.test',
    created_at: 1,
    last_used: 1,
    proxy_configured: false,
    status: 'active',
    quota: {
      models: { 'gemini-3-flash': { percentage: 50, resetTime: date } },
      quota_groups: [
        {
          display_name: 'Gemini',
          buckets: [
            {
              bucket_id: 'week',
              window: 'weekly',
              remaining_fraction: remaining,
              reset_time: date,
            },
          ],
        },
      ],
    },
  };
}
it('checks the start threshold, deadline and disabled accounts separately from the running cycle', () => {
  const accounts = [
    account('low', 0.05),
    account('past', 0.6, now),
    account('future', 0.8, now + 86400001),
    { ...account('off'), proxy_enabled: false },
    account('end', 0.06, now + 86400000),
  ];
  expect(weeklyBoostCandidates(accounts, 'gemini', now).map((row) => row.id)).toEqual(['end']);
  const mode = { family: 'gemini' as const, targets: [{ id: 'low', resetAt }] };
  expect(weeklyBoostCandidates(accounts, 'gemini', now, mode).map((row) => row.id)).toEqual([
    'low',
  ]);
  expect(weeklyBoostCandidates(accounts, 'gemini', resetAt, mode)).toEqual([]);
  expect(weeklyBoostCandidates([account('low', 0)], 'gemini', now, mode)).toEqual([]);
});
it('keeps the first matching cycle and breaks equal reset times by model order', () => {
  const source = account('selected');
  const quota = source.quota!;
  const model = quota.models['gemini-3-flash'];
  const selected = {
    ...source,
    quota: { ...quota, models: { 'gemini-3-pro': model, 'gemini-3-flash': model } },
  };
  const targets = [
    { id: 'selected', resetAt },
    { id: 'selected', resetAt: resetAt + 1 },
  ];
  expect(
    weeklyBoostCandidates([account('other'), selected], 'gemini', now, {
      family: 'gemini',
      targets,
    }),
  ).toEqual([
    {
      id: 'selected',
      label: 'selected@example.test',
      model: 'gemini-3-pro',
      resetAt,
      percentage: 42,
    },
  ]);
});
it('opens once, applies a subset and stops without changing saved priorities', async () => {
  const save = vi.fn(async () => {});
  const accounts = [account('first'), account('second'), account('third')];
  const mode = {
    family: 'gemini' as const,
    targets: [
      { id: 'second', resetAt },
      { id: 'third', resetAt },
    ],
  };
  const panel = (active: boolean) => (
    <WeeklyBoostPanel accounts={accounts} value={active ? mode : null} onChange={save}>
      <WeeklyBoostBadge id="first" />
      <WeeklyBoostBadge id="second" />
      <WeeklyBoostBadge id="third" />
    </WeeklyBoostPanel>
  );
  const view = render(panel(false));
  await screen.findByRole('dialog');
  expect(screen.getAllByText('gemini-3-flash')).toHaveLength(3);
  fireEvent.click(screen.getAllByRole('checkbox')[1]);
  view.rerender(panel(false));
  fireEvent.click(screen.getByText('cloud.card.boost-start'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(save).toHaveBeenCalledExactlyOnceWith(mode);
  view.rerender(panel(true));
  expect(screen.getAllByText('cloud.card.boost-active')).toHaveLength(2);
  fireEvent.click(screen.getByText('cloud.card.boost-stop'));
  await waitFor(() => expect(save).toHaveBeenLastCalledWith(null));
});
