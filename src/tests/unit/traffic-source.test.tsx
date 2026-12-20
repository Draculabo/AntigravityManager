import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, expect, it, vi } from 'vitest';
import en from '@/localization/en';
import {
  TrafficModelFamilies,
  ModelCost,
} from '@/modules/proxy-gateway/traffic-monitor/components/TrafficModelFamilies';
import { Route as TrafficRoute } from '@/routes/traffic';
import type { UsageOverviewInput } from '@/modules/proxy-gateway/audit/usage-overview.schema';

const transport = vi.hoisted(() => ({ nativeTraffic: vi.fn(), auditUsageOverview: vi.fn() }));
vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      workspace: { sessionActivity: { nativeTraffic: transport.nativeTraffic } },
      gateway: { auditUsageOverview: transport.auditUsageOverview },
    },
  },
}));
vi.mock('@/modules/cloud-account/hooks/useCloudAccounts', () => ({
  useCloudAccounts: () => ({ data: [] }),
}));
vi.mock('@/modules/proxy-gateway/traffic-monitor/components/TrafficMonitorHeader', () => ({
  TrafficMonitorHeader: ({ navigation }: { navigation: ReactNode }) => (
    <header>{navigation}</header>
  ),
}));

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function renderActivity(view: ReactNode) {
  const language = createInstance();
  await language.init({ lng: 'en', resources: { en: { translation: en } } });
  return render(
    <I18nextProvider i18n={language}>
      <QueryClientProvider client={queryClient}>{view}</QueryClientProvider>
    </I18nextProvider>,
  );
}

async function renderTrafficRoute() {
  const root = createRootRoute();
  const trafficOptions = {
    ...TrafficRoute.options,
    id: '/traffic',
    path: '/traffic',
    getParentRoute: () => root,
  };
  const routeTree = root.addChildren([TrafficRoute.update(trafficOptions)]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/traffic'] }),
  });
  await renderActivity(<RouterProvider router={router} />);
}

it('combines proxy and local totals while marking only the local model row', async () => {
  const timestamp = Date.now() - 1000;
  const model = 'gemini-3-flash';
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const title = 'Review the current release.';
  transport.nativeTraffic.mockResolvedValue({
    asOf: Date.now(),
    incomplete: false,
    sessionTitles: { [sessionId]: title },
    records: [
      {
        id: 'a'.repeat(64),
        sessionId,
        storage: 'cli',
        timestamp,
        model,
        input: 2000,
        cache: 1500,
        output: 100,
        thinking: null,
        duration: null,
        status: 'success',
      },
    ],
  });
  const gateway = {
    requests: 2,
    attempts: 2,
    retriedRequests: 0,
    failedRequests: 0,
    incompleteRequests: 0,
    inputTokens: 800,
    peakInputTokens: 400,
    outputTokens: 200,
    cacheReadTokens: 0,
    cacheInputTokens: 800,
    cacheMeasuredAttempts: 2,
    reasoningTokens: 0,
    reasoningMeasuredAttempts: 0,
  };
  transport.auditUsageOverview.mockImplementation(async ({ from, to }: UsageOverviewInput) => ({
    from,
    to,
    totals: gateway,
    bucketMs: 86_400_000,
    buckets: Array.from({ length: 7 }, (_, offset) => ({
      timestamp: new Date(new Date(from).setDate(new Date(from).getDate() + offset)).getTime(),
      ...gateway,
    })),
    models: { rows: [{ ...gateway, key: model }], truncated: false },
    sessions: { rows: [], truncated: false },
    accounts: { rows: [], truncated: false },
  }));

  await renderTrafficRoute();
  fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Combined' }), { button: 0 });
  expect(await screen.findByText('3,100', { selector: 'dd', exact: true })).toBeVisible();
  const models = screen.getByRole('region', { name: en.traffic['usage-by-model'] });
  const native = within(models).getByRole('rowheader', { name: /gemini-3-flash Local traffic/ });
  const proxy = within(models).getByRole('rowheader', { name: model });
  expect(within(native).getByText('Local traffic')).toHaveClass('border-violet-300');
  expect(within(proxy).queryByText('Local traffic')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Sessions' }));
  expect(await screen.findByText(title)).toBeVisible();
});

function seedLocalTraffic() {
  vi.stubGlobal('electron', { onTrafficAuditEvent: () => () => undefined });
  const timestamp = Date.now() - 1000;
  const sessionId = '11111111-1111-4111-8111-111111111111';
  transport.nativeTraffic.mockResolvedValue({
    asOf: Date.now(),
    incomplete: false,
    sessionTitles: { [sessionId]: 'Review the current release.' },
    records: ['desktop', 'ide', 'cli'].map((storage, index) => ({
      id: index.toString().repeat(64),
      sessionId,
      storage,
      timestamp,
      model: 'gemini-3-flash',
      input: 2000,
      cache: 1500,
      output: 100,
      thinking: null,
      duration: null,
      status: 'success',
    })),
  });
  transport.auditUsageOverview.mockRejectedValue(new Error('Gateway audit unavailable'));
}

it('keeps the selected Traffic view and date range when switching source tabs', async () => {
  seedLocalTraffic();
  await renderTrafficRoute();
  expect(await screen.findByText(en.traffic['usage-load-failed'])).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Proxy' })).toHaveAttribute('aria-selected', 'true');
  expect(transport.nativeTraffic).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '30 days' }));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Local' }), { button: 0 });
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'Local' })).toHaveAttribute('aria-selected', 'true'),
  );
  expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
  expect(
    await screen.findByRole('heading', { name: en.traffic['usage-token-chart'] }),
  ).toBeVisible();
  for (const name of ['App / IDE', 'Antigravity IDE', 'Antigravity CLI']) {
    expect(screen.getByRole('rowheader', { name: `${name} Local traffic` })).toBeVisible();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Sessions' }));
  expect(
    await screen.findByRole('heading', { name: en.traffic['usage-by-session'] }),
  ).toBeVisible();
  expect(screen.getByText('Review the current release.')).toBeVisible();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Proxy' }), { button: 0 });
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'Proxy' })).toHaveAttribute('aria-selected', 'true'),
  );
  expect(screen.getByRole('button', { name: 'Sessions' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
});

it('inspects local session details and compares Context and Requests for the same records', async () => {
  seedLocalTraffic();
  await renderTrafficRoute();
  expect(await screen.findByText(en.traffic['usage-load-failed'])).toBeVisible();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Local' }), { button: 0 });
  expect(
    await screen.findByRole('heading', { name: en.traffic['usage-token-chart'] }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Sessions' }));
  fireEvent.click(await screen.findByRole('button', { name: en.traffic['usage-inspect-session'] }));
  const timeline = await screen.findByRole('region', {
    name: en.traffic['usage-session-inspector'],
  });
  const generation = await within(timeline).findAllByRole(
    'button',
    {
      name: /gemini-3-flash.*2,000/,
    },
    {
      timeout: 15_000,
    },
  );
  fireEvent.click(generation[0]);
  const detail = await screen.findByRole('dialog', { name: /Traffic detail/ });
  expect((await within(detail).findAllByText('gemini-3-flash')).length).toBeGreaterThan(0);
  fireEvent.keyDown(detail, { key: 'Escape' });
  await waitFor(() => expect(detail).not.toBeInTheDocument());
  fireEvent.click(within(timeline).getByRole('button', { name: en.common.close }));
  fireEvent.click(screen.getByRole('button', { name: 'Context' }));
  expect(
    await screen.findByRole('heading', { name: en.traffic['usage-cache-chart'] }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /^Requests$/ }));
  expect(
    await screen.findByRole('region', { name: en.traffic.trends['activity-title'] }),
  ).toBeVisible();
  await waitFor(() => expect(screen.getByText('3 total · page 1')).toBeVisible(), {
    timeout: 10_000,
  });
  expect(screen.getByRole('button', { name: en.traffic['usage-csv-export'] })).toBeEnabled();
  fireEvent.change(screen.getByLabelText(en.traffic['usage-client']), { target: { value: 'cli' } });
  expect(await screen.findByText('1 total · page 1')).toBeVisible();
  expect(transport.nativeTraffic).toHaveBeenCalledTimes(1);
});

it('expands model variants with their original costs and separates local usage', async () => {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
  const base = {
    requests: 1,
    attempts: 1,
    retriedRequests: 0,
    failedRequests: 0,
    incompleteRequests: 0,
    inputTokens: 12,
    outputTokens: 3,
    peakInputTokens: 12,
    cacheReadTokens: 0,
    cacheInputTokens: 12,
    cacheMeasuredAttempts: 1,
    reasoningTokens: 0,
    reasoningMeasuredAttempts: 0,
  };
  const rows = [
    { ...base, key: 'gemini-3.8-flash-high', pricedAttempts: 1, estimatedCostUsd: 0.12 },
    { ...base, key: 'gemini-3.8-flash-low', pricedAttempts: 1, estimatedCostUsd: 0.03 },
    { ...base, key: 'gemini-3.8-flash-medium', local: true as const },
  ];
  render(
    <I18nextProvider i18n={i18n}>
      <table>
        <tbody>
          <TrafficModelFamilies
            rows={rows}
            local={false}
            renderRow={(row) => (
              <tr key={row.key}>
                <th>{row.key}</th>
                <td>
                  <ModelCost rows={[row]} />
                </td>
              </tr>
            )}
          />
        </tbody>
      </table>
    </I18nextProvider>,
  );
  const button = screen.getByRole('button', { name: 'gemini-3.8-flash (2)' });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('$0.15')).toBeVisible();
  expect(screen.getByText('30')).toBeVisible();
  expect(screen.getByText('gemini-3.8-flash-medium')).toBeVisible();
  expect(screen.queryByText('gemini-3.8-flash-high')).not.toBeInTheDocument();
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('$0.12')).toBeVisible();
  expect(screen.getByText('$0.03')).toBeVisible();
  fireEvent.click(button);
  expect(screen.queryByText('$0.12')).not.toBeInTheDocument();
});
