// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '@/localization/en';
import zh from '@/localization/zh-CN';
import { GatewayUserTokens } from '@/modules/proxy-gateway/components/GatewayUserTokens';
import { GatewayUserTokenForm } from '@/modules/proxy-gateway/components/GatewayUserTokenForm';
import { TrafficUserTokenFilter } from '@/modules/proxy-gateway/traffic-monitor/components/TrafficUserTokenFilter';
import type {
  GatewayUserTokenSettings,
  GatewayUserTokenSummary,
} from '@/modules/proxy-gateway/user-tokens/gateway-user-token.schema';

const userTokens = vi.hoisted(() => ({
  list: vi.fn(),
  filterOptions: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  rotate: vi.fn(),
}));
const revealSecret = vi.hoisted(() => vi.fn());

vi.mock('@/ipc/manager', () => ({
  ipc: { client: { gateway: { userTokens }, config: { service: { revealSecret } } } },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    search,
  }: {
    children: ReactNode;
    to: string;
    search: Record<string, unknown>;
  }) => (
    <a
      href={
        to === '/proxy'
          ? `/proxy?view=${String(search.view)}`
          : `/traffic?view=requests&page=0&search=&tab=model&tokenId=${String(search.tokenId)}`
      }
    >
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
      <GatewayUserTokens
        baseUrl={baseUrl}
        hasGatewayKey={hasGatewayKey}
        modelOptions={[{ id: 'gemini-3.7-flash', name: 'Gemini Flash' }]}
      />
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

it('shows the name for an applied request filter and matches a full token through its digest', async () => {
  const exactId = '133cb85f-f9bf-4834-a125-4a29215ba3d5';
  const list = [
    { id, name: 'Team IDE', suffix: 'aB12' },
    { id: exactId, name: 'Build scripts', suffix: secret.slice(-4) },
  ];
  const interrupted = Promise.withResolvers<typeof list>();
  userTokens.filterOptions
    .mockResolvedValueOnce(list)
    .mockReturnValueOnce(interrupted.promise)
    .mockResolvedValueOnce(list.slice(1));
  const onApply = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TrafficUserTokenFilter tokenId={id} onApply={onApply} />
    </QueryClientProvider>,
  );
  const details = (await screen.findByText('Team IDE')).closest('details');
  if (!details) {
    throw new Error('Missing user token filter selector');
  }
  details.open = true;
  fireEvent(details, new Event('toggle'));

  const search = await screen.findByRole<HTMLInputElement>('searchbox');
  fireEvent.change(search, { target: { value: 'build' } });
  expect(screen.getByRole('button', { name: /Build scripts/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Team IDE/ })).toBeNull();
  fireEvent.change(search, { target: { value: '••••ab12' } });
  expect(screen.getByRole('button', { name: /Team IDE/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Build scripts/ })).toBeNull();

  expect(screen.getAllByRole('searchbox')).toEqual([search]);
  expect(fireEvent.paste(search, { clipboardData: { getData: () => ` ${secret}\n` } })).toBe(false);
  expect(search.value).toBe('');
  const digest = createHash('sha256').update(secret).digest('hex');
  await waitFor(() =>
    expect(userTokens.filterOptions.mock.calls[1]).toEqual([
      { kind: 'digest', digest },
      { signal: expect.any(AbortSignal) },
    ]),
  );

  fireEvent.change(search, { target: { value: 'Team' } });
  await act(async () => {
    interrupted.resolve(list.slice(1));
  });
  expect(screen.getByRole('button', { name: /Team IDE/ })).toBeTruthy();
  expect(onApply).not.toHaveBeenCalled();

  fireEvent.paste(search, { clipboardData: { getData: () => secret } });
  await waitFor(() => expect(onApply).toHaveBeenCalledWith(exactId));
});

it('requires gateway key setup before showing the creation form', async () => {
  mount(false);
  const create = screen.getByRole<HTMLButtonElement>('button', {
    name: 'proxy.user-tokens.create',
  });
  expect(create.disabled).toBe(true);
  expect(screen.getByText('proxy.user-tokens.error-gateway-key-required')).toBeTruthy();
  expect(
    screen.getByRole('link', { name: 'proxy.user-tokens.open-setup' }).getAttribute('href'),
  ).toBe('/proxy?view=settings');
  expect(await screen.findByText('proxy.user-tokens.empty')).toBeTruthy();
});

it('copies invocation examples with a user-token placeholder without reading the primary key', async () => {
  const writeClipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  mount(true);
  fireEvent.click(screen.getByRole('button', { name: 'proxy.examples.title' }));
  const examples = within(screen.getByRole('dialog', { name: 'proxy.examples.title' }));
  expect(
    examples.getByText(/curl http:\/\/localhost:8045\/v1\/chat\/completions/).textContent,
  ).toContain('Authorization: Bearer YOUR_USER_TOKEN');
  fireEvent.click(examples.getByRole('button', { name: 'Anthropic' }));
  fireEvent.click(examples.getByRole('button', { name: 'Python' }));
  fireEvent.click(examples.getByRole('button', { name: 'proxy.examples.copy' }));
  await waitFor(() =>
    expect(writeClipboard).toHaveBeenCalledWith(
      expect.stringContaining('api_key="YOUR_USER_TOKEN"'),
    ),
  );
  expect(writeClipboard).toHaveBeenCalledWith(expect.stringContaining('client.messages.create('));
  expect(revealSecret).not.toHaveBeenCalled();
});

it('preserves existing policies when saving an edit with the optional sections closed', () => {
  const initial: GatewayUserTokenSettings = {
    name: 'Original client',
    description: 'Existing note',
    enabled: false,
    expiresAt: Date.UTC(2024, 0, 1, 9, 30, 45),
    models: ['private/previous-model'],
    allowedCidrs: ['192.0.2.0/24'],
    requestsPerMinute: 10,
    tokenBudget: { kind: 'daily', limit: 1000 },
  };
  const onSave = vi.fn();
  render(
    <GatewayUserTokenForm
      initial={initial}
      editing
      modelOptions={[]}
      busy={false}
      onSave={onSave}
      onCancel={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'proxy.user-tokens.name' }), {
    target: { value: 'Renamed client' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'proxy.user-tokens.save' }));
  expect(onSave).toHaveBeenCalledWith({ ...initial, name: 'Renamed client' });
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
  const editor = screen.getByRole('dialog', { name: 'proxy.user-tokens.create-title' });
  const form = within(editor).getByRole('form', { name: 'proxy.user-tokens.create-title' });
  const models = within(form).getByRole('button', { name: 'proxy.user-tokens.models' });
  const networks = within(form).getByRole('button', { name: 'proxy.user-tokens.ip' });
  const limits = within(form).getByRole('button', { name: 'proxy.user-tokens.usage-limits' });
  expect(models.getAttribute('aria-expanded')).toBe('false');
  expect(limits.getAttribute('aria-expanded')).toBe('false');
  fireEvent.change(within(form).getByLabelText('proxy.user-tokens.name'), {
    target: { value: 'Team IDE' },
  });
  fireEvent.click(models);
  fireEvent.change(within(form).getByLabelText('proxy.user-tokens.pattern-allow'), {
    target: { value: 'gemini-*, team-?' },
  });
  fireEvent.change(within(form).getByLabelText('proxy.user-tokens.pattern-deny'), {
    target: { value: '*-image*' },
  });
  const model = within(form).getByRole('combobox', { name: 'proxy.user-tokens.add-model' });
  fireEvent.keyDown(model, { key: 'Enter' });
  fireEvent.click(screen.getByRole('option', { name: 'Gemini Flash · gemini-3.7-flash' }));
  fireEvent.click(networks);
  fireEvent.change(within(form).getByRole('textbox', { name: 'proxy.user-tokens.ip' }), {
    target: { value: '127.0.0.1' },
  });
  fireEvent.click(limits);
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
    modelRules: { allow: ['gemini-*', 'team-?'], deny: ['*-image*'] },
    allowedCidrs: ['127.0.0.1'],
    requestsPerMinute: 15,
    tokenBudget: null,
  });

  const reveal = await screen.findByRole('dialog', { name: 'proxy.user-tokens.reveal-title' });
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
  const table = await screen.findByRole('table', { name: 'proxy.user-tokens.title' });
  expect(within(table).getByRole('rowheader', { name: /Team IDE/ })).toBeTruthy();
  expect(screen.queryByDisplayValue(secret)).toBeNull();
  expect(
    JSON.stringify(client.getQueriesData({ queryKey: ['gateway-user-tokens'] })),
  ).not.toContain(secret);
  expect(
    screen.getByRole('link', { name: 'proxy.user-tokens.requests' }).getAttribute('href'),
  ).toBe(`/traffic?view=requests&page=0&search=&tab=model&tokenId=${id}`);
});

it('uses the localized action.retry key on list failure and preserves retry request behavior', async () => {
  const retryDeferred = Promise.withResolvers<{ rows: GatewayUserTokenSummary[]; total: number }>();
  userTokens.list
    .mockRejectedValueOnce(new Error('Gateway offline'))
    .mockReturnValueOnce(retryDeferred.promise);

  mount(true);

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toBe('proxy.user-tokens.list-failed');
  const retryButton = screen.getByRole<HTMLButtonElement>('button', { name: 'action.retry' });
  expect(retryButton).toBeTruthy();
  expect(retryButton.disabled).toBe(false);
  expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull();
  expect(en.action.retry).toBe('Retry');
  expect(zh.action.retry).toBe('重试');

  fireEvent.click(retryButton);

  await waitFor(() => {
    expect(userTokens.list).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status').textContent).toBe('common.loading');
  });
  expect(userTokens.list).toHaveBeenNthCalledWith(1, { offset: 0 });
  expect(userTokens.list).toHaveBeenNthCalledWith(2, { offset: 0 });

  await act(async () => {
    retryDeferred.resolve({ rows: [], total: 0 });
  });

  await waitFor(() => {
    expect(screen.queryByRole('alert')).toBeNull();
  });
  expect(await screen.findByText('proxy.user-tokens.empty')).toBeTruthy();
});
