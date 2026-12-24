// @vitest-environment happy-dom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLOUD_ACCOUNT_ALERT_POLICY } from '@/modules/cloud-account/services/cloud-account-alert-policy.schema';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { serviceConfigPlaceholder } from '@/modules/config/settings-change';
import {
  DesktopPreferencesSchema,
  type SettingsConfig,
} from '@/modules/config/service-config.schema';
import { Route as ProxyRoute } from '@/routes/proxy';

const state = vi.hoisted(() => ({
  view: undefined as 'settings' | 'tokens' | undefined,
  serviceAvailable: true,
  serviceLoading: false,
  saveConfig: vi.fn(async () => {}),
  retryService: vi.fn(async () => [{ isError: false }]),
  recordServiceApplication: vi.fn(),
  gatewayStatus: vi.fn(async () => ({ running: false, port: 8045 })),
  config: null as SettingsConfig | null,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => ({ view: state.view }),
  }),
  Link: ({
    to,
    search,
    children,
    className,
    'aria-current': ariaCurrent,
  }: {
    to: string;
    search?: Record<string, string>;
    children: ReactNode;
    className?: string;
    'aria-current'?: 'page';
  }) => {
    const query = search && Object.keys(search).length > 0 ? `?${new URLSearchParams(search)}` : '';
    return (
      <a href={`${to}${query}`} className={className} aria-current={ariaCurrent}>
        {children}
      </a>
    );
  },
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('@/modules/config/hooks/useAppConfig', () => ({
  useAppConfig: () => ({
    config: state.config,
    isLoading: false,
    saveConfig: state.saveConfig,
    serviceAvailable: state.serviceAvailable,
    serviceLoading: state.serviceLoading,
    retryService: state.retryService,
    recordServiceApplication: state.recordServiceApplication,
    saveOutcomes: [],
    applyIssues: [],
    restartFields: [],
    applicationState: null,
    hasUnsavedChanges: false,
    isSaving: false,
    retrySave: vi.fn(async () => {}),
  }),
}));

vi.mock('@/modules/cloud-account/hooks/useCloudAccounts', () => ({
  useCloudAccounts: () => ({ data: [] }),
}));

vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      gateway: {
        status: () => state.gatewayStatus(),
        auditStats: vi.fn(async () => ({
          rows: 0,
          databaseBytes: 0,
          archives: { status: 'complete' as const, bytes: 0, files: 0 },
          droppedCount: 0,
        })),
        thoughtStats: vi.fn(async () => ({ sessions: 0, databaseBytes: 0, writeFailures: 0 })),
        userTokens: {
          list: vi.fn(async () => ({ rows: [], total: 0 })),
        },
      },
      config: {
        service: {
          update: vi.fn(),
          revealSecret: vi.fn(async () => ({ value: '' })),
          writeSecret: vi.fn(),
          generateKey: vi.fn(),
        },
      },
    },
  },
}));

vi.mock('@/modules/proxy-gateway/components/GatewayTools', () => ({
  GatewayTools: () => <div data-testid="gateway-tools" />,
}));

vi.mock('@/modules/proxy-gateway/components/GatewayUserTokens', () => ({
  GatewayUserTokens: () => <div data-testid="gateway-user-tokens" />,
}));

const ProxyPage = ProxyRoute.options.component!;

function renderProxy() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ProxyPage />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.view = undefined;
  state.serviceAvailable = true;
  state.serviceLoading = false;
  state.config = {
    ...DesktopPreferencesSchema.strip().parse(DEFAULT_APP_CONFIG),
    ...serviceConfigPlaceholder(),
    ...DEFAULT_CLOUD_ACCOUNT_ALERT_POLICY,
  };
});

afterEach(() => {
  cleanup();
});

describe('Proxy route B+C layout', () => {
  it('renders three view links and mounts GatewayTools only on connections view', () => {
    const { client } = renderProxy();
    const nav = screen.getByRole('navigation', { name: 'proxy.workspace.title' });
    const links = nav.querySelectorAll('a');
    expect(Array.from(links).map((link) => link.getAttribute('href'))).toEqual([
      '/proxy',
      '/proxy?view=tokens',
      '/proxy?view=settings',
    ]);
    expect(links[0]?.getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('gateway-tools')).toBeTruthy();
    expect(document.querySelector('#gateway-api-key')).toBeNull();
    client.clear();
  });

  it('mounts GatewayUserTokens on tokens view', () => {
    state.view = 'tokens';
    const { client } = renderProxy();
    expect(
      screen.getByRole('link', { name: 'proxy.user-tokens.title' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(screen.getByTestId('gateway-user-tokens')).toBeTruthy();
    expect(screen.queryByTestId('gateway-tools')).toBeNull();
    client.clear();
  });

  it('prioritizes API key, account strategy, and listener open on settings view while collapsing lower-frequency groups', () => {
    state.view = 'settings';
    const { client } = renderProxy();
    expect(
      screen.getByRole('link', { name: 'proxy.workspace.settings' }).getAttribute('aria-current'),
    ).toBe('page');

    expect(document.querySelector('#gateway-api-key')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'proxy.account-strategy.title' })).toBeTruthy();
    expect(screen.getByLabelText('proxy.config.lan_access')).toBeTruthy();
    expect(screen.getByLabelText('proxy.config.port')).toBeTruthy();

    const ipSummary = screen.getByText('proxy.config.ip_access_title');
    expect(ipSummary.closest('details')?.hasAttribute('open')).toBe(false);

    const modelsSummary = screen.getByText('proxy.workspace.models');
    expect(modelsSummary.closest('details')?.hasAttribute('open')).toBe(false);

    const upstreamSummary = screen.getByText('proxy.workspace.upstream');
    expect(upstreamSummary.closest('details')?.hasAttribute('open')).toBe(false);

    const recordsSummary = screen.getByText('proxy.workspace.records');
    expect(recordsSummary.closest('details')?.hasAttribute('open')).toBe(false);

    fireEvent.click(modelsSummary);
    expect(modelsSummary.closest('details')?.hasAttribute('open')).toBe(true);
    expect(screen.getByText('proxy.mapping.title')).toBeTruthy();
    client.clear();
  });

  it('renders error feedback with retry when service config is unavailable', () => {
    state.serviceAvailable = false;
    const { client } = renderProxy();
    const retry = screen.getByRole('button', { name: 'settings.service-retry' });
    fireEvent.click(retry);
    expect(state.retryService).toHaveBeenCalledTimes(1);
    client.clear();
  });
});
