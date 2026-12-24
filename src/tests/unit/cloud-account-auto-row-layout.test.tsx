// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { createElement, type ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudAccountGrid } from '@/modules/cloud-account/components/CloudAccountGrid';
import { AccountSelectionProvider } from '@/modules/cloud-account/stores/AccountSelectionProvider';
import type { OrganizedCloudAccountView } from '@/modules/cloud-account/cloud-account-organization.schema';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';

const mockState = vi.hoisted(() => ({
  openValidation: vi.fn(),
  grouped: false,
  launchWorkspaceForAccountMock: vi.fn(),
  saveConfigMock: vi.fn(),
  toastMock: vi.fn(),
  modelAvailability: [] as Array<{
    accountId: string;
    modelId: string;
    status?: number;
    reason: string;
    detectedAt: number;
    unavailableUntil: number;
    message?: string;
  }>,
  cycleUsageResult: {
    totalTokens: 1234,
    cachedTokens: 200,
    countedRequests: 3,
    ambiguousRequests: 0,
    missingUsageRequests: 0,
    missingCachedRequests: 0,
    accountIdentity: 'verified-google-account' as const,
  },
}));

vi.mock('react-i18next', async () => {
  const { createInstance } = await import('i18next');
  const { default: en } = await import('@/localization/en');
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
  return { useTranslation: () => ({ t: i18n.t, i18n }) };
});

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: mockState.toastMock }),
  toast: mockState.toastMock,
}));

vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      gateway: {
        modelAvailability: vi.fn(async () => mockState.modelAvailability),
      },
      cloud: {
        manualWarmup: vi.fn(),
        clearServiceDisabled: vi.fn(),
        cycleUsage: vi.fn(async () => mockState.cycleUsageResult),
      },
      workspace: {
        launchForAccount: (...args: unknown[]) => mockState.launchWorkspaceForAccountMock(...args),
      },
    },
  },
}));

vi.mock('@/modules/workspace/actions/workspace', () => ({
  launchWorkspaceForAccount: (...args: unknown[]) =>
    mockState.launchWorkspaceForAccountMock(...args),
}));

vi.mock('@/modules/config/hooks/useAppConfig', () => ({
  useAppConfig: () => ({
    config: { model_visibility: {} },
    saveConfig: mockState.saveConfigMock,
  }),
}));

vi.mock('@/modules/cloud-account/hooks/useProviderGrouping', async () => {
  const { groupModelsByProvider } = await import('@/modules/cloud-account/utils/provider-grouping');
  return {
    useProviderGrouping: () => ({
      enabled: mockState.grouped,
      getAccountStats: (account: CloudAccountView) =>
        groupModelsByProvider(account.quota?.models ?? {}, {}),
      isProviderCollapsed: () => false,
      toggleProviderCollapse: vi.fn(),
    }),
  };
});

vi.mock('@/modules/cloud-account/hooks/useAccountModelAvailability', () => ({
  useAccountModelAvailability: (accountId: string) =>
    mockState.modelAvailability.filter((entry) => entry.accountId === accountId),
}));

vi.mock('@/modules/cloud-account/hooks/useOpenAccountValidationLink', () => ({
  useOpenAccountValidationLink: () => ({ isPending: false, open: mockState.openValidation }),
}));

vi.mock('@/modules/cloud-account/components/CloudAccountProxyDialog', () => ({
  CloudAccountProxyDialog: () =>
    createElement('button', { type: 'button', 'aria-label': 'Network proxy' }, 'Proxy'),
}));

vi.mock('@/modules/cloud-account/components/CloudAccountProjectIdDialog', () => ({
  CloudAccountProjectIdDialog: () =>
    createElement('button', { type: 'button', 'aria-label': 'Project ID' }, 'Project ID'),
}));

vi.mock('@/modules/cloud-account/components/ManualWarmupDialog', () => ({
  ManualWarmupDialog: () =>
    createElement('button', { type: 'button', 'aria-label': 'Warm up now' }, 'Warm up now'),
}));

vi.mock('@/modules/cloud-account/hooks/use-account-cycle-usage', () => ({
  useAccountCycleUsage: (
    _accountId: string,
    groups: Array<{ display_name: string }> | undefined,
  ) => {
    if (!groups || groups.length === 0) {
      return { requests: [], entries: [], isLoading: false };
    }
    const request = {
      id: 'cycle-1',
      groupName: groups[0].display_name,
      from: Date.now() - 3600_000,
      to: Date.now() + 3600_000,
    };
    return {
      requests: [request],
      entries: [{ request, result: mockState.cycleUsageResult, failed: false }],
      isLoading: false,
    };
  },
}));

function makeAccount(
  id: string,
  overrides: Partial<OrganizedCloudAccountView> = {},
): OrganizedCloudAccountView {
  return {
    id,
    provider: 'google',
    name: `Demo ${id}`,
    email: `${id}@example.com`,
    created_at: 1_700_000_000,
    last_used: 1_700_000_000,
    proxy_configured: false,
    is_active: false,
    is_active_classic: false,
    is_active_ide: false,
    is_active_agy: false,
    quota: {
      subscription_tier: 'pro',
      official_model_ids: ['gemini-3.8-flash-high', 'claude-sonnet-4-6'],
      models: {
        'gemini-3.8-flash-high': { percentage: 72, resetTime: '2099-01-01T02:00:00Z' },
        'claude-sonnet-4-6': { percentage: 44, resetTime: '2099-01-01T03:00:00Z' },
      },
      quota_groups: [
        {
          display_name: 'Gemini Models',
          buckets: [
            {
              bucket_id: 'gemini-5h',
              window: '5h',
              display_name: '5 hour',
              remaining_fraction: 0.72,
              reset_time: '2099-01-01T02:00:00Z',
            },
            {
              bucket_id: 'gemini-weekly',
              window: 'weekly',
              display_name: 'Weekly',
              remaining_fraction: 0.91,
              reset_time: '2099-01-07T00:00:00Z',
            },
          ],
        },
        {
          display_name: 'Claude Models',
          buckets: [
            {
              bucket_id: 'claude-5h',
              window: '5h',
              display_name: '5 hour',
              remaining_fraction: 0.44,
              reset_time: '2099-01-01T03:00:00Z',
            },
            {
              bucket_id: 'claude-weekly',
              window: 'weekly',
              display_name: 'Weekly',
              remaining_fraction: 0.63,
              reset_time: '2099-01-07T00:00:00Z',
            },
          ],
        },
      ],
    },
    ...overrides,
  };
}

function renderGrid(overrides: Partial<ComponentProps<typeof CloudAccountGrid>> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const props: ComponentProps<typeof CloudAccountGrid> = {
    accounts: [makeAccount('alpha'), makeAccount('beta')],
    sourceAccountCount: 2,
    gridLayout: 'auto',
    quotaWindow: 'both',
    quotaGroupVisibility: {
      fiveHour: { gemini: true, claude: true },
      weekly: { gemini: true, claude: true },
    },
    recommendationsByAccount: new Map(),
    hasActiveTierFilter: false,
    onRefresh: vi.fn(),
    onDelete: vi.fn(),
    onSwitch: vi.fn(),
    onManageIdentity: vi.fn(),
    onResetTierFilter: vi.fn(),
    ...overrides,
  };

  const result = render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(AccountSelectionProvider, null, createElement(CloudAccountGrid, props)),
    ),
  );

  return { ...result, props };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockState.grouped = false;
  mockState.modelAvailability = [];
  mockState.launchWorkspaceForAccountMock.mockResolvedValue({ pid: 4321 });
});

afterEach(() => {
  cleanup();
});

describe('CloudAccountGrid auto high-density row layout', () => {
  it('renders rows in auto layout with one checkbox per account and no header checkbox', () => {
    const accounts = Array.from({ length: 8 }, (_, index) => makeAccount(`user-${index}`));
    const { container } = renderGrid({
      accounts,
      sourceAccountCount: accounts.length,
      gridLayout: 'auto',
    });

    const grid = container.querySelector('[data-slot="cloud-account-grid"]');
    const header = container.querySelector('[data-slot="cloud-account-row-header"]');
    const firstRow = container.querySelector('[data-presentation="row"]');
    const firstRowGrid = firstRow?.firstElementChild;
    expect(grid).toHaveClass('@container');
    expect(header).toBeInTheDocument();
    for (const trackClass of [
      '@[600px]:grid-cols-[minmax(132px,1.1fr)_minmax(76px,0.55fr)_minmax(130px,1.35fr)_165px]',
      '@[760px]:grid-cols-[minmax(158px,1.15fr)_minmax(126px,0.9fr)_minmax(220px,1.65fr)_168px]',
      '@[960px]:grid-cols-[minmax(196px,1.25fr)_minmax(144px,1fr)_minmax(348px,2.65fr)_178px]',
    ]) {
      expect(header?.className).toContain(trackClass);
      expect(firstRowGrid?.className).toContain(trackClass);
    }
    expect(container.querySelectorAll('[data-presentation="row"]')).toHaveLength(8);
    expect(screen.getAllByRole('checkbox')).toHaveLength(8);
    const toggle = within(header as HTMLElement).getByRole('button');
    fireEvent.click(toggle);
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(8);
    fireEvent.click(toggle);
    expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(8);
  });

  it('preserves card and compact layouts across the other four layout options and omits header when empty', () => {
    const layouts: Array<{
      layout: ComponentProps<typeof CloudAccountGrid>['gridLayout'];
      expectedPresentation: 'card' | null;
      expectHeader: boolean;
    }> = [
      { layout: '2-col', expectedPresentation: 'card', expectHeader: false },
      { layout: '3-col', expectedPresentation: 'card', expectHeader: false },
      { layout: 'list', expectedPresentation: 'card', expectHeader: false },
      { layout: 'compact', expectedPresentation: null, expectHeader: false },
    ];

    for (const { layout, expectedPresentation, expectHeader } of layouts) {
      const { container, unmount } = renderGrid({ gridLayout: layout });
      expect(Boolean(container.querySelector('[data-slot="cloud-account-row-header"]'))).toBe(
        expectHeader,
      );
      if (expectedPresentation === 'card') {
        expect(container.querySelectorAll('[data-presentation="card"]')).toHaveLength(2);
      } else {
        expect(container.querySelectorAll('[data-slot="cloud-account-card"]')).toHaveLength(0);
        expect(screen.getAllByRole('article')).toHaveLength(2);
      }
      unmount();
    }

    const empty = renderGrid({
      accounts: [],
      sourceAccountCount: 0,
      gridLayout: 'auto',
    });
    expect(
      empty.container.querySelector('[data-slot="cloud-account-row-header"]'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('No cloud accounts added yet.')).toBeInTheDocument();
  });

  it('shows comparison metrics directly and expands full details and tools on demand', () => {
    const longEmail =
      'very.long.account.identifier.for.regression.verification@sub.domain.example.com';
    const baseQuota = makeAccount('long-user').quota!;
    const account = makeAccount('long-user', {
      email: longEmail,
      is_active_ide: true,
      proxy_configured: true,
      organization: {
        alias: 'Primary Dev',
        group: 'Core Team',
        tags: ['ide', 'backup'],
      },
      quota: {
        ...baseQuota,
        quota_groups: baseQuota.quota_groups?.map((group, index) => ({
          ...group,
          model_ids: [index === 0 ? 'gemini-3.8-flash-high' : 'claude-sonnet-4-6'],
        })),
        ai_credits: { credits: 250, expiryDate: '2099-05-01T00:00:00Z' },
      },
    });

    const { container } = renderGrid({
      accounts: [account],
      sourceAccountCount: 1,
      gridLayout: 'auto',
    });

    const row = within(screen.getByRole('article', { name: longEmail }));
    const emailNode = row.getByTitle(longEmail);
    expect(emailNode).toHaveTextContent(longEmail);
    expect(emailNode).toHaveClass('truncate');
    expect(row.getByText('Primary Dev')).toBeInTheDocument();
    expect(row.getByText('Core Team')).toBeInTheDocument();
    expect(row.getByText('ide')).toBeInTheDocument();
    expect(row.getByText('backup')).toBeInTheDocument();
    expect(row.getByText('Proxy')).toBeInTheDocument();
    expect(row.getByRole('group', { name: 'Client usage' })).toHaveTextContent('IDE');
    expect(row.getByText('72%')).toBeInTheDocument();
    expect(row.getByText('44%')).toBeInTheDocument();
    expect(row.getByText('91%')).toBeInTheDocument();
    expect(row.queryByText('63%')).not.toBeInTheDocument();
    expect(
      row.getByRole('button', { name: '1 more quota items · Open details to view' }),
    ).toBeInTheDocument();
    expect(row.getAllByText(/reset:/i).length).toBeGreaterThanOrEqual(3);
    expect(row.getAllByRole('progressbar').length).toBeGreaterThanOrEqual(3);
    expect(container.querySelector('[data-slot="cloud-account-row-details"]')).toBeNull();

    const detailsButton = row.getByRole('button', { name: 'Details' });
    expect(detailsButton).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(detailsButton);

    expect(detailsButton).toHaveAttribute('aria-expanded', 'true');
    const detailsPanel = document.querySelector('[data-slot="cloud-account-row-details"]');
    expect(detailsPanel).toBeInTheDocument();
    const details = within(detailsPanel as HTMLElement);
    expect(details.getByText(longEmail)).toHaveClass('break-all');
    expect(details.getByText('Detailed quota')).toBeInTheDocument();
    expect(details.getByText('Current cycle local usage')).toBeInTheDocument();
    expect(details.getByRole('button', { name: 'Model Visibility' })).toBeInTheDocument();
    expect(details.getByRole('button', { name: 'Warm up now' })).toBeInTheDocument();
    expect(details.getByRole('button', { name: 'Project ID' })).toBeInTheDocument();
    expect(details.getByRole('button', { name: 'Network proxy' })).toBeInTheDocument();
    expect(details.getByRole('button', { name: 'Refresh Quota' })).toBeInTheDocument();
    expect(details.getByRole('button', { name: 'Identity Profile' })).toBeInTheDocument();
    expect(details.getByRole('button', { name: 'Launch Isolated IDE' })).toBeInTheDocument();
    expect(details.getByRole('button', { name: 'Delete Account' })).toBeInTheDocument();

    expect(detailsPanel).toHaveAttribute('role', 'dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(detailsButton).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('[data-slot="cloud-account-row-details"]')).toBeNull();
  });

  it('offers only current models in the details visibility menu', async () => {
    const account = makeAccount('catalog');
    const quota = account.quota!;
    quota.official_model_ids = ['models/gemini-3.8-flash-high', 'gemini-3.5-flash-lite'];
    for (const id of ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-3-flash']) {
      quota.models[id] = { percentage: 100, resetTime: '' };
    }
    renderGrid({ accounts: [account], sourceAccountCount: 1, gridLayout: 'auto' });
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const panel = within(await screen.findByRole('dialog'));
    fireEvent.keyDown(panel.getByRole('button', { name: 'Model Visibility' }), { key: 'Enter' });
    const menu = within(await screen.findByRole('menu'));
    expect(menu.getAllByRole('menuitem')).toHaveLength(1);
    expect(menu.getByTitle('gemini-3.8-flash-high')).toBeVisible();
  });

  it('highlights selected rows with a left accent indicator while keeping Actions and Details independent', async () => {
    const account = makeAccount('selected-row');
    const { container } = renderGrid({
      accounts: [account],
      sourceAccountCount: 1,
      gridLayout: 'auto',
    });

    const rowElement = container.querySelector('[data-presentation="row"]') as HTMLElement;
    const checkbox = screen.getByRole('checkbox', { name: account.email });
    expect(rowElement).not.toHaveAttribute('data-selected');

    fireEvent.click(checkbox);
    await waitFor(() => {
      expect(checkbox).toBeChecked();
      expect(rowElement).toHaveAttribute('data-selected', 'true');
      expect(rowElement.className).toContain('before:bg-primary');
    });

    const detailsButton = screen.getByRole('button', { name: 'Details' });
    fireEvent.click(detailsButton);
    expect(detailsButton).toHaveAttribute('aria-expanded', 'true');
    expect(checkbox).toBeChecked();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(detailsButton).toHaveAttribute('aria-expanded', 'false');

    const actionsTrigger = screen.getByRole('button', { name: `Actions ${account.email}` });
    fireEvent.keyDown(actionsTrigger, { key: 'ArrowDown' });
    const menu = await screen.findByRole('menu');
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
    expect(checkbox).toBeChecked();
    expect(rowElement).toHaveAttribute('data-selected', 'true');
  });

  it('provides keyboard-accessible row Actions menu separate from row selection', async () => {
    const account = makeAccount('keyboard');
    const { props } = renderGrid({
      accounts: [account],
      sourceAccountCount: 1,
      gridLayout: 'auto',
    });

    const checkbox = screen.getByRole('checkbox', { name: account.email });
    const actionsTrigger = screen.getByRole('button', { name: `Actions ${account.email}` });

    fireEvent.keyDown(actionsTrigger, { key: 'ArrowDown' });
    const refreshItem = await screen.findByRole('menuitem', { name: 'Refresh Quota' });
    fireEvent.click(refreshItem);
    expect(props.onRefresh).toHaveBeenCalledExactlyOnceWith(account.id);
    expect(checkbox).not.toBeChecked();

    fireEvent.keyDown(actionsTrigger, { key: 'Enter' });
    const identityItem = await screen.findByRole('menuitem', { name: 'Identity Profile' });
    fireEvent.click(identityItem);
    expect(props.onManageIdentity).toHaveBeenCalledExactlyOnceWith(account.id);

    fireEvent.keyDown(actionsTrigger, { key: 'Enter' });
    const launchItem = await screen.findByRole('menuitem', { name: 'Launch Isolated IDE' });
    fireEvent.click(launchItem);
    await waitFor(() => {
      expect(mockState.launchWorkspaceForAccountMock).toHaveBeenCalledExactlyOnceWith(account.id);
    });

    fireEvent.keyDown(actionsTrigger, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    fireEvent.keyDown(actionsTrigger, { key: 'Enter' });
    const detailsItem = await screen.findByRole('menuitem', { name: 'Details' });
    const detailsTrigger = screen.getByRole('button', { name: 'Details', hidden: true });
    fireEvent.click(detailsItem);
    expect(detailsTrigger).toHaveAttribute('aria-expanded', 'true');
    const panel = await screen.findByRole('dialog');
    expect(panel).toHaveAttribute('id', detailsTrigger.getAttribute('aria-controls'));
    fireEvent.keyDown(panel, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.keyDown(actionsTrigger, { key: 'Enter' });
    const deleteItem = await screen.findByRole('menuitem', { name: 'Delete Account' });
    fireEvent.click(deleteItem);
    expect(props.onDelete).toHaveBeenCalledExactlyOnceWith(account.id);
    expect(checkbox).not.toBeChecked();
  });

  it('respects quota window, group visibility, minimal mode, and provider groupings in auto rows', () => {
    const account = makeAccount('filter-user');
    const view = renderGrid({
      accounts: [account],
      sourceAccountCount: 1,
      gridLayout: 'auto',
      quotaWindow: '5h',
    });

    const row = within(screen.getByRole('article', { name: account.email }));
    expect(row.getByText('72%')).toBeInTheDocument();
    expect(row.getByText('44%')).toBeInTheDocument();
    expect(row.queryByText('91%')).not.toBeInTheDocument();
    expect(row.queryByText('63%')).not.toBeInTheDocument();

    view.rerender(
      createElement(
        QueryClientProvider,
        { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        createElement(
          AccountSelectionProvider,
          null,
          createElement(CloudAccountGrid, {
            ...view.props,
            quotaWindow: 'weekly',
          }),
        ),
      ),
    );
    expect(row.queryByText('72%')).not.toBeInTheDocument();
    expect(row.getByText('91%')).toBeInTheDocument();
    expect(row.getByText('63%')).toBeInTheDocument();

    view.rerender(
      createElement(
        QueryClientProvider,
        { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        createElement(
          AccountSelectionProvider,
          null,
          createElement(CloudAccountGrid, {
            ...view.props,
            quotaWindow: 'both',
            quotaGroupVisibility: {
              fiveHour: { gemini: false, claude: false },
              weekly: { gemini: false, claude: false },
            },
          }),
        ),
      ),
    );
    expect(row.queryByText('No quota data')).not.toBeInTheDocument();
    expect(row.queryByText('No weekly quota data')).not.toBeInTheDocument();
    expect(row.queryByText('72%')).not.toBeInTheDocument();
    expect(row.queryByText('91%')).not.toBeInTheDocument();

    view.rerender(
      createElement(
        QueryClientProvider,
        { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        createElement(
          AccountSelectionProvider,
          null,
          createElement(CloudAccountGrid, {
            ...view.props,
            quotaWindow: 'both',
            isMinimalMode: true,
          }),
        ),
      ),
    );
    expect(row.getByText('72%')).toBeInTheDocument();
    expect(row.getByText('91%')).toBeInTheDocument();
    expect(row.queryByText('63%')).not.toBeInTheDocument();

    mockState.grouped = true;
    view.rerender(
      createElement(
        QueryClientProvider,
        { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        createElement(
          AccountSelectionProvider,
          null,
          createElement(CloudAccountGrid, {
            ...view.props,
            quotaWindow: '5h',
            isMinimalMode: false,
          }),
        ),
      ),
    );
    expect(row.getByRole('progressbar', { name: 'Overall' })).toBeInTheDocument();
  });

  it.each(['failed', 'succeeded'] as const)(
    'routes verification and copy to the same account when refresh %s',
    (refreshStatus) => {
      const account = makeAccount('verify', {
        health: {
          validation: {
            status: 'requires_action',
            reason: 'VALIDATION_REQUIRED',
            has_verification_link: true,
          },
        },
        quota: {
          ...makeAccount('verify').quota!,
          subscription_status: {
            refresh_status: refreshStatus,
            checked_at: 1,
            observation_status: 'known',
          },
        },
      });
      renderGrid({ accounts: [makeAccount('other'), account], sourceAccountCount: 2 });
      const row = within(screen.getByRole('article', { name: account.email }));
      expect(row.getByText('91%')).toBeVisible();
      fireEvent.click(row.getByRole('button', { name: 'Verify' }));
      fireEvent.click(row.getByRole('button', { name: 'Copy verification link' }));
      expect(mockState.openValidation.mock.calls).toEqual([
        [account.id],
        [account.id, 'copy', 'proxy'],
      ]);
      const history = row.queryByRole('button', { name: 'History' });
      if (refreshStatus === 'failed') {
        expect(row.getByText('Subscription not updated')).toBeVisible();
        fireEvent.click(row.getByRole('button', { name: 'History' }));
        expect(screen.getByRole('dialog')).toBeVisible();
      } else {
        expect(row.queryByText('Subscription not updated')).toBeNull();
        expect(history).toBeNull();
      }
    },
  );

  it('keeps refresh failure, credit overage, live limit, and quarantine controls visible in auto rows', () => {
    mockState.modelAvailability = [
      {
        accountId: 'notice-user',
        modelId: 'gemini-3.8-flash-high',
        status: 429,
        reason: 'rate_limited',
        detectedAt: Date.now() - 10_000,
        unavailableUntil: Date.now() + 60_000,
      },
    ];

    const noticeAccount = makeAccount('notice-user', {
      quota: {
        ...makeAccount('notice-user').quota!,
        subscription_status: {
          refresh_status: 'failed',
          checked_at: 1,
          observation_status: 'known',
        },
        ai_credits: { credits: 10, expiryDate: '', minimumForOverage: 50 },
      },
    });
    const disabledAccount = makeAccount('blocked-user', {
      status_reason: 'service_disabled',
      health: {
        service_disabled: {
          status: 'disabled',
          reason: 'tos',
          has_appeal_link: false,
        },
      },
    });

    renderGrid({
      accounts: [noticeAccount, disabledAccount],
      sourceAccountCount: 2,
      gridLayout: 'auto',
    });

    const noticeRow = within(screen.getByRole('article', { name: noticeAccount.email }));
    expect(noticeRow.queryByRole('button', { name: 'Verify' })).toBeNull();
    expect(noticeRow.queryByRole('button', { name: 'History' })).toBeNull();
    expect(noticeRow.getByText('HTTP 429')).toBeInTheDocument();
    expect(
      noticeRow.getByText(
        'Subscription refresh failed or was incomplete; showing the previous record.',
      ),
    ).toBeInTheDocument();
    expect(
      noticeRow.getByText(
        'You need more AI Credits to keep using models after your quota runs out.',
      ),
    ).toBeInTheDocument();

    const blockedRow = within(screen.getByRole('article', { name: disabledAccount.email }));
    expect(
      blockedRow.getByText(
        'Service has been disabled by Google (ToS violation). Models are unavailable.',
      ),
    ).toBeInTheDocument();
    expect(blockedRow.getByRole('button', { name: 'Clear quarantine' })).toBeInTheDocument();
  });
});
