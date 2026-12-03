// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import en from '@/localization/en';
import { CloudAccountSwitchHistory } from '@/modules/cloud-account/components/CloudAccountSwitchHistory';
import type { CloudAccountSwitchHistoryEntry } from '@/modules/cloud-account/cloud-account-switch-history.schema';

const { getSwitchStatus } = vi.hoisted(() => ({ getSwitchStatus: vi.fn() }));
vi.mock('@/modules/cloud-account/actions/cloud', () => ({ getSwitchStatus }));

const i18n = createInstance();

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderHistory() {
  const queryClient = new QueryClient();
  const user = userEvent.setup();
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <CloudAccountSwitchHistory
          accounts={[{ id: 'known-account-id', email: 'a@example.com' }]}
        />
      </QueryClientProvider>
    </I18nextProvider>,
  );
  const trigger = screen.getByRole('button', { name: en.cloud['switch-history'].title });
  return { trigger, user };
}

describe('recent client account switches', () => {
  it('loads on keyboard open and displays the latest result without exposing unknown account IDs', async () => {
    const olderTimestamp = Date.parse('2026-11-15T00:00:00Z');
    const latestTimestamp = Date.parse('2026-11-16T00:00:00Z');
    const entries: CloudAccountSwitchHistoryEntry[] = [
      {
        id: '5466132c-2ffe-43ea-a693-29838899f60d',
        accountId: 'known-account-id',
        target: 'classic',
        trigger: 'manual',
        timestamp: olderTimestamp,
        durationMs: 1250,
        result: 'succeeded',
      },
      {
        id: '84271b43-a253-44df-bc0e-85c1cf492159',
        accountId: 'removed-account-id',
        target: 'ide',
        trigger: 'quota-and-rate-limited',
        timestamp: latestTimestamp,
        durationMs: 42,
        result: 'failed',
        stage: 'process-close',
      },
      {
        id: '02341fdb-17e2-4f52-ba15-bd383f2d91f1',
        accountId: null,
        target: 'agy',
        trigger: 'rate-limited',
        timestamp: olderTimestamp + 10000,
        durationMs: 7,
        result: 'failed',
        stage: 'account-load',
      },
    ];
    const response = Promise.withResolvers<{ recentSwitches: CloudAccountSwitchHistoryEntry[] }>();
    getSwitchStatus.mockReturnValueOnce(response.promise);
    const { trigger, user } = renderHistory();
    expect(getSwitchStatus).not.toHaveBeenCalled();

    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard('{Enter}');

    const history = en.cloud['switch-history'];
    const dialog = screen.getByRole('dialog', { name: history.title });
    expect(within(dialog).getByRole('status')).toHaveTextContent(history.loading);
    expect(getSwitchStatus).toHaveBeenCalledWith({ includeRecentSwitches: true });

    response.resolve({ recentSwitches: entries });
    const [latest, beforeLookup, oldest] = await within(dialog).findAllByRole('listitem');
    expect(latest).toHaveTextContent(history['unknown-account']);
    expect(latest).toHaveTextContent(en.cloud.card['client-ide']);
    expect(latest).toHaveTextContent(history.trigger['quota-and-rate-limited']);
    expect(latest).toHaveTextContent('42 ms');
    expect(latest).toHaveTextContent(
      i18n.t('cloud.switch-history.failed', { stage: history.stage['process-close'] }),
    );
    expect(latest.querySelector('time')).toHaveAttribute('datetime', '2026-11-16T00:00:00.000Z');
    expect(beforeLookup).toHaveTextContent(history['unknown-account']);
    expect(beforeLookup).toHaveTextContent(en.cloud.card['client-cli']);
    expect(beforeLookup).toHaveTextContent(history.trigger['rate-limited']);
    expect(oldest).toHaveTextContent('a@example.com');
    expect(oldest).toHaveTextContent(en.cloud.card['client-app']);
    expect(oldest).toHaveTextContent(history.trigger.manual);
    expect(oldest).toHaveTextContent('1.25 sec');
    expect(oldest).toHaveTextContent(history.confirmed);
    expect(dialog).not.toHaveTextContent('removed-account-id');
    expect(dialog).not.toHaveTextContent('known-account-id');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it.each([
    ['transport failure', new Error('synthetic transport failure')],
    ['unavailable storage', { recentSwitches: null }],
    ['missing projection', {}],
  ])('retries after %s and reports a successful empty history', async (_failure, response) => {
    if (response instanceof Error) {
      getSwitchStatus.mockRejectedValueOnce(response);
    } else {
      getSwitchStatus.mockResolvedValueOnce(response);
    }
    getSwitchStatus.mockResolvedValueOnce({ recentSwitches: [] });
    const { trigger, user } = renderHistory();
    await user.click(trigger);

    const dialog = screen.getByRole('dialog');
    const history = en.cloud['switch-history'];
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(history['load-failed']);
    await user.click(within(dialog).getByRole('button', { name: en.action.retry }));
    expect(await within(dialog).findByText(history.empty)).toBeVisible();
  });
});
