// @vitest-environment happy-dom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GatewayUserTokens } from '@/modules/proxy-gateway/components/GatewayUserTokens';
import type {
  GatewayUserTokenSettings,
  GatewayUserTokenSummary,
} from '@/modules/proxy-gateway/user-tokens/gateway-user-token.schema';

const userTokens = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  rotate: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { gateway: { userTokens } } } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, search }: { children: ReactNode; search: Record<string, unknown> }) => (
    <a href={`/traffic?view=requests&page=0&search=&tab=model&tokenId=${String(search.tokenId)}`}>
      {children}
    </a>
  ),
}));

const baseUrl = 'http://localhost:8045';
const id = '4b628dd9-e613-40be-878f-1cbfc2adcf97';
const secret = `agm-user-${'x'.repeat(43)}`;

function mount(hasGatewayKey: boolean): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GatewayUserTokens baseUrl={baseUrl} hasGatewayKey={hasGatewayKey} modelOptions={[]} />
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  vi.resetAllMocks();
  userTokens.list.mockResolvedValue({ rows: [], total: 0 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('requires gateway key setup before showing the creation form', async () => {
  mount(false);
  const create = screen.getByRole<HTMLButtonElement>('button', {
    name: 'proxy.user-tokens.create',
  });
  expect(create.disabled).toBe(true);
  expect(screen.getByText('proxy.user-tokens.error-gateway-key-required')).toBeTruthy();
  expect(await screen.findByText('proxy.user-tokens.empty')).toBeTruthy();
});

it('issues a token with its policies, copies the connection once, and leaves a redacted list and audit link', async () => {
  const client = mount(true);
  const writeClipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  userTokens.create.mockImplementation(async (settings: GatewayUserTokenSettings) => {
    const token: GatewayUserTokenSummary = {
      ...settings,
      id,
      suffix: secret.slice(-4),
      createdAt: 1,
      updatedAt: 1,
      lastUsedAt: null,
      usage: {
        requests: 0,
        failedRequests: 0,
        inputTokens: 0,
        outputTokens: 0,
        incompleteRequests: 0,
        budgetUsedTokens: 0,
        budgetRemainingTokens: null,
        budgetResetsAt: null,
      },
    };
    userTokens.list.mockResolvedValue({ rows: [token], total: 1 });
    return { token, secret };
  });
  await screen.findByText('proxy.user-tokens.empty');
  fireEvent.click(screen.getByRole('button', { name: 'proxy.user-tokens.create' }));
  const form = screen.getByRole('form', { name: 'proxy.user-tokens.create-title' });
  fireEvent.change(within(form).getByLabelText('proxy.user-tokens.name'), {
    target: { value: 'Team IDE' },
  });
  fireEvent.change(within(form).getByLabelText('proxy.user-tokens.models'), {
    target: { value: 'gemini-3.7-flash' },
  });
  fireEvent.change(within(form).getByLabelText('proxy.user-tokens.ip'), {
    target: { value: '127.0.0.1' },
  });
  fireEvent.change(within(form).getByLabelText('proxy.user-tokens.rpm'), {
    target: { value: '15' },
  });
  fireEvent.click(within(form).getByRole('button', { name: 'proxy.user-tokens.create' }));
  expect(userTokens.create).toHaveBeenCalledWith({
    name: 'Team IDE',
    description: '',
    enabled: true,
    expiresAt: null,
    models: ['gemini-3.7-flash'],
    allowedCidrs: ['127.0.0.1'],
    requestsPerMinute: 15,
    tokenBudget: null,
  });

  const reveal = await screen.findByRole('dialog');
  expect(within(reveal).getByDisplayValue(secret)).toBeTruthy();
  fireEvent.click(
    within(reveal).getByRole('button', { name: 'proxy.user-tokens.copy-connection' }),
  );
  await waitFor(() =>
    expect(writeClipboard).toHaveBeenCalledWith(
      JSON.stringify({ baseUrl, apiKey: secret }, null, 2),
    ),
  );
  fireEvent.click(within(reveal).getByRole('button', { name: 'common.close' }));
  expect(await screen.findByText('Team IDE')).toBeTruthy();
  expect(screen.queryByDisplayValue(secret)).toBeNull();
  expect(
    JSON.stringify(client.getQueriesData({ queryKey: ['gateway-user-tokens'] })),
  ).not.toContain(secret);
  expect(
    screen.getByRole('link', { name: 'proxy.user-tokens.requests' }).getAttribute('href'),
  ).toBe(`/traffic?view=requests&page=0&search=&tab=model&tokenId=${id}`);
});
