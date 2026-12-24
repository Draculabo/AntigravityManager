import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TrafficMonitorPage } from '@/modules/proxy-gateway/traffic-monitor/TrafficMonitorPage';

const mocks = vi.hoisted(() => ({ clear: vi.fn(), read: vi.fn(), sessionOptions: vi.fn() }));
const i18nState = vi.hoisted(() => ({
  instance: null as import('i18next').i18n | null,
}));
vi.mock('react-i18next', async () => {
  const { createInstance } = await import('i18next');
  const { default: en } = await import('@/localization/en');
  const { default: zhCn } = await import('@/localization/zh-CN');
  const { mergeLocaleCatalog } = await import('@/localization/locale-catalog');
  const instance = createInstance();
  await instance.init({
    lng: 'en',
    fallbackLng: false,
    interpolation: { escapeValue: false },
    resources: {
      en: { translation: en },
      'zh-CN': { translation: mergeLocaleCatalog(en, zhCn) },
    },
  });
  i18nState.instance = instance;
  return {
    useTranslation: () => ({
      i18n: instance,
      t: instance.t,
    }),
  };
});
vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      gateway: {
        auditUsageActivity: async () => [],
        auditList: mocks.read,
        auditSessionOptions: mocks.sessionOptions,
        auditClear: mocks.clear,
        auditStats: async () => ({
          rows: 1,
          databaseBytes: 0,
          archives: { status: 'complete', bytes: 0, files: 0 },
          droppedCount: 0,
        }),
        auditFilterOptions: async () => ({ accountIds: [], modelFamilies: [] }),
      },
    },
  },
}));
vi.mock('@/modules/proxy-gateway/traffic-monitor/components/TrafficTable', () => ({
  TrafficTable: () => null,
}));
vi.mock('@/modules/proxy-gateway/traffic-monitor/TrafficDetailDialog', () => ({
  TrafficDetailDialog: () => null,
}));
const clients: QueryClient[] = [];
beforeEach(async () => {
  await i18nState.instance?.changeLanguage('en');
  mocks.clear.mockReset();
  mocks.read.mockReset().mockResolvedValue({ items: [], total: 1 });
  mocks.sessionOptions.mockReset().mockResolvedValue({ rows: [] });
  vi.stubGlobal('electron', { onTrafficAuditEvent: () => () => undefined });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.unstubAllGlobals();
});
function mount(page = 0, sessionId?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  clients.push(client);
  const change = vi.fn();
  render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(TrafficMonitorPage, {
        initialPage: page,
        initialSessionId: sessionId,
        initialSearch: 'filtered',
        onFiltersChange: change,
      }),
    ),
  );
  return { client, change };
}
it('states category-wide scope and cancels without calling the owner', async () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Clear category' }));
  expect(
    screen.getByText(
      'Clear all Model requests records, including those outside the current filters? Thought Store and diagnostic files are unaffected.',
    ),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'action.cancel' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(mocks.clear).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Confirm clear' })).toBeNull();
});
it('renders the localized cancel label in zh-CN and cancels without calling the owner', async () => {
  await i18nState.instance?.changeLanguage('zh-CN');
  mount();
  fireEvent.click(screen.getByRole('button', { name: '清空当前分类' }));
  expect(screen.queryByRole('button', { name: 'action.cancel' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(mocks.clear).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '确认清空' })).toBeNull();
});
it('disables duplicate submission and keeps the actual owner count visible without a page reset', async () => {
  let finish!: (value: { affected: number }) => void;
  mocks.clear.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { change } = mount(2);
  fireEvent.click(screen.getByRole('button', { name: 'Clear category' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm clear' }));
  expect(screen.getByRole('button', { name: 'Clearing…' }).hasAttribute('disabled')).toBe(true);
  expect(mocks.clear).toHaveBeenCalledExactlyOnceWith({ trafficClass: 'model' });
  await act(async () => finish({ affected: 7 }));
  expect((await screen.findByRole('status')).textContent).toContain(
    'Cleared 7 records from Model requests.',
  );
  // The current page can be refreshed safely without remounting away the receipt.
  expect(change).not.toHaveBeenCalled();
});
it('reports uncertain failure, refreshes cached data and requires a fresh confirmation', async () => {
  mocks.clear.mockRejectedValue(new Error('private synthetic owner failure'));
  const { client } = mount();
  await waitFor(() => expect(client.isFetching()).toBe(0));
  fireEvent.click(screen.getByRole('button', { name: 'Clear category' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm clear' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Clear completion was not confirmed. Refresh before retrying; in-flight capture may have stopped.',
  );
  expect(screen.queryByRole('button', { name: 'Confirm clear' })).toBeNull();
  await waitFor(() => expect(mocks.read.mock.calls.length).toBeGreaterThan(1));
});
it('finds title matches beyond the first page, distinguishes duplicates, and applies their exact key', async () => {
  const sessionId = 'tenant-one:session_%';
  const otherId = 'tenant-one:other';
  const title = 'Review desktop layout';
  const next = { sessionId: 'earlier-cursor', lastSeen: 1500, through: 1600 };
  mocks.sessionOptions.mockImplementation(async (input) => {
    if (input.kind === 'selected') {
      return {
        rows: [{ sessionId: input.sessionId, title: 'Initial conversation', lastSeen: 1400 }],
      };
    }
    if (input.text === 'desktop' && !input.cursor) {
      return { rows: [], next };
    }
    if (input.text === 'desktop' && input.cursor) {
      return {
        rows: [
          { sessionId, title, lastSeen: 1300 },
          { sessionId: otherId, title, lastSeen: 1250 },
        ],
      };
    }
    return { rows: [] };
  });
  const { change, client } = mount(0, 'tenant-one:initial');
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(mocks.read).toHaveBeenLastCalledWith(
    expect.objectContaining({ sessionId: 'tenant-one:initial' }),
  );
  const details = screen.getByText('Initial conversation').closest('details');
  if (!details) {
    throw new Error('Session filter disclosure is absent');
  }
  details.open = true;
  fireEvent(details, new Event('toggle'));
  const input = screen.getByRole('searchbox', { name: 'Search session titles' });
  fireEvent.change(input, { target: { value: ' desktop ' } });
  expect(change).not.toHaveBeenCalled();
  fireEvent.submit(input.closest('form')!);
  const matches = await screen.findAllByRole('button', { name: /Review desktop layout/ });
  expect(matches).toHaveLength(2);
  expect(matches[0].textContent).toContain(sessionId);
  expect(matches[1].textContent).toContain(otherId);
  fireEvent.click(matches[1]);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0, sessionId: otherId }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset session' }));
  expect(change).toHaveBeenLastCalledWith(
    expect.objectContaining({ page: 0, sessionId: undefined }),
  );
});
