import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ThoughtRecordPage } from '@/modules/proxy-gateway/thought-store/thought-management.schema';

const mocks = vi.hoisted(() => ({
  sessions: vi.fn(),
  records: vi.fn(),
  detail: vi.fn(),
  remove: vi.fn(),
  clear: vi.fn(),
}));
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
        thoughtSessions: mocks.sessions,
        thoughtRecords: mocks.records,
        thoughtRecord: mocks.detail,
        thoughtDelete: mocks.remove,
        thoughtClear: mocks.clear,
      },
    },
  },
}));
import { ThoughtDiagnosticsPanel } from '@/modules/proxy-gateway/components/ThoughtDiagnosticsPanel';
const summary = (id: number) => ({
  id,
  model: `model-${id}`,
  createdAt: 1,
  oversized: false,
  oversizedBytes: null,
  sourceFamily: 'gemini',
  thoughtBytes: 10,
});
const page = (id = 1): ThoughtRecordPage => ({
  version: 1,
  records: [summary(id)],
  throughId: 2,
  nextCursor: id === 1 ? 1 : null,
  complete: id !== 1,
});
let client: QueryClient;
beforeEach(async () => {
  await i18nState.instance?.changeLanguage('en');
  vi.resetAllMocks();
  mocks.sessions.mockResolvedValue([
    { sessionKey: 'session-one', lastAccessed: 1, bytes: 10, recordCount: 700 },
  ]);
  mocks.records.mockResolvedValue(page());
  mocks.detail.mockResolvedValue({ thought: 'saved reasoning', signature: null, oversized: false });
  mocks.remove.mockResolvedValue({ sessions: 1, records: 700 });
  mocks.clear.mockResolvedValue({ sessions: 1, records: 700 });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(createElement(QueryClientProvider, { client }, createElement(ThoughtDiagnosticsPanel)));
});
afterEach(() => {
  cleanup();
  client.clear();
});
async function selectSession() {
  fireEvent.click(await screen.findByRole('button', { name: /session-one/u }));
}

it('pages a selected session with its original high-water ID and clears the previous detail', async () => {
  await selectSession();
  fireEvent.click(await screen.findByRole('button', { name: /model-1/u }));
  expect(await screen.findByText('saved reasoning')).toBeTruthy();
  mocks.records.mockResolvedValueOnce(page(2));
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(await screen.findByRole('button', { name: /model-2/u })).toBeTruthy();
  expect(mocks.records).toHaveBeenLastCalledWith({
    sessionKey: 'session-one',
    afterId: 1,
    throughId: 2,
    limit: 50,
  });
  expect(screen.queryByText('saved reasoning')).toBeNull();
  expect(screen.getByRole('button', { name: 'Next page' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
  expect(await screen.findByRole('button', { name: /model-1/u })).toBeTruthy();
});

it('requires confirmation, supports cancellation and reports sessions separately from records', async () => {
  await screen.findByText('session-one');
  fireEvent.click(screen.getByRole('button', { name: 'Delete session history' }));
  expect(mocks.remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(mocks.remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Delete session history' }));
  fireEvent.click(screen.getByRole('button', { name: 'Click again to delete this session' }));
  await waitFor(() =>
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ sessionKey: 'session-one' }),
  );
  expect(await screen.findByText('Deleted 1 sessions and 700 records.')).toBeTruthy();
});

it('refreshes after an uncertain clear without retrying it and requires fresh confirmation', async () => {
  mocks.clear.mockRejectedValueOnce(new Error('private path'));
  fireEvent.click(screen.getByRole('button', { name: 'Clear reasoning history' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm clear' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'The operation could not be confirmed. History was refreshed; check it before trying again.',
  );
  expect(screen.queryByText(/private path/u)).toBeNull();
  await waitFor(() => expect(mocks.sessions.mock.calls.length).toBeGreaterThan(1));
  expect(mocks.clear).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Deleted 1 sessions/u)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Clear reasoning history' }));
  expect(mocks.clear).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
});

it.each([
  { language: 'en', refreshLabel: 'Refresh' },
  { language: 'zh-CN', refreshLabel: '刷新' },
] as const)(
  'shows session-list failure with localized retry in $language',
  async ({ language, refreshLabel }) => {
    cleanup();
    client.clear();
    await i18nState.instance?.changeLanguage(language);
    mocks.sessions.mockRejectedValueOnce(new Error('unavailable'));
    client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(createElement(QueryClientProvider, { client }, createElement(ThoughtDiagnosticsPanel)));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'proxy.persistence.refresh' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: refreshLabel }));
    expect(await screen.findByText('session-one')).toBeTruthy();
  },
);

it('shows record-list and detail failures with deliberate retry and a missing-record state', async () => {
  mocks.records.mockRejectedValueOnce(new Error('unavailable'));
  await selectSession();
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'proxy.persistence.refresh' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  mocks.detail.mockRejectedValueOnce(new Error('unavailable'));
  fireEvent.click(await screen.findByRole('button', { name: /model-1/u }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'proxy.persistence.refresh' })).toBeNull();
  mocks.detail.mockResolvedValueOnce(null);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(
    await screen.findByText('This record is no longer available. Refresh the session.'),
  ).toBeTruthy();
});

it('shows an empty page explicitly', async () => {
  mocks.records.mockResolvedValueOnce({
    version: 1,
    records: [],
    throughId: 0,
    nextCursor: null,
    complete: true,
  });
  await selectSession();
  expect(await screen.findByText('No saved reasoning records in this page.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Next page' }).hasAttribute('disabled')).toBe(true);
});

it('keeps durable Thought counts visible while reporting incomplete recovery cleanup', async () => {
  mocks.clear.mockResolvedValueOnce({
    sessions: 1,
    records: 700,
    recoveryComplete: false,
    recovery: [{ owner: 'responses', state: 'failed', removed: 0, unknown: 0 }],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Clear reasoning history' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm clear' }));
  expect(await screen.findByText('Deleted 1 sessions and 700 records.')).toBeTruthy();
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Thought records were processed, but some recovery-history cleanup is unconfirmed. Refresh and check before another operation.',
  );
  expect(mocks.clear).toHaveBeenCalledOnce();
});
