// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GatewayTools } from '@/modules/proxy-gateway/components/GatewayTools';

const gateway = vi.hoisted(() => ({
  agentTools: {
    status: vi.fn(),
    configure: vi.fn(),
    remove: vi.fn(),
    preview: vi.fn(),
    restore: vi.fn(),
  },
  openCodeStatus: vi.fn(),
  syncOpenCode: vi.fn(),
  clearOpenCode: vi.fn(),
  readOpenCodeConfig: vi.fn(),
  restoreOpenCode: vi.fn(),
  revokeOpenCodeKey: vi.fn(),
  clientConfig: { status: vi.fn(), preview: vi.fn(), mutate: vi.fn() },
  dsh: { status: vi.fn(), preview: vi.fn(), sync: vi.fn(), remove: vi.fn() },
  connectionProfiles: { list: vi.fn(), save: vi.fn(), preview: vi.fn(), mutate: vi.fn() },
}));
vi.mock('@/ipc/manager', () => ({ ipc: { client: { gateway } } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    search,
    children,
  }: {
    to: string;
    search: TrafficLinkSearch | (() => TrafficLinkSearch);
    children: ReactNode;
  }) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(typeof search === 'function' ? search() : search)) {
      if (value !== undefined) {
        params.set(key, String(value));
      }
    }
    return <a href={`${to}?${params}`}>{children}</a>;
  },
}));
type TrafficLinkSearch = Record<string, string | number | undefined>;

const baseUrl = 'http://localhost:8045';
const model = 'gemini-3-flash';
const hash = 'a'.repeat(64);
const settingsFieldLabels = [
  'agent-tools.address',
  'client-config.default-model',
  'client-config.tool-config-file',
];

function mount(hasGatewayKey = true, trafficRecordingEnabled = true, quickModels = [model]) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <GatewayTools
        baseUrl={baseUrl}
        quickModels={quickModels}
        hasGatewayKey={hasGatewayKey}
        trafficRecordingEnabled={trafficRecordingEnabled}
      />
    </QueryClientProvider>,
  );
}

function row(name: string) {
  return within(screen.getByRole('region', { name }));
}

beforeEach(() => {
  vi.resetAllMocks();
  gateway.agentTools.status.mockResolvedValue({ isConfigured: false });
  gateway.openCodeStatus.mockResolvedValue({ isConfigured: false, models: [] });
  gateway.clientConfig.status.mockResolvedValue({ exists: false });
  gateway.clientConfig.preview.mockResolvedValue({ sourceHash: hash, changed: false });
  gateway.dsh.status.mockImplementation(async ({ profile }) => ({ exists: profile === 'web' }));
  gateway.dsh.preview.mockResolvedValue({ sourceHash: hash, baseUrl: null });
  gateway.connectionProfiles.list.mockResolvedValue([]);
  gateway.connectionProfiles.save.mockResolvedValue({ id: 'test-profile' });
  gateway.connectionProfiles.preview.mockResolvedValue({ sourceHash: hash });
});
afterEach(cleanup);

it('uses the same direct connection controls for every tool', async () => {
  mount();
  const tools = [
    'Claude Code',
    'Codex',
    'Grok Build',
    'OpenCode',
    'Hermes',
    'OpenClaw',
    'DSH',
    'Kimi Code',
    'Qwen Code',
    'Factory Droid',
    'Gemini CLI',
    'Antigravity CLI',
    'Pi',
  ];
  await waitFor(() => {
    for (const name of tools) {
      const button = row(name).getByRole('button', { name: 'client-config.tool-connect' });
      expect(button).toHaveProperty('disabled', false);
      expect(row(name).getByRole('button', { name: 'client-config.tool-more' })).toBeTruthy();
    }
  });
  expect(screen.queryByText('client-config.manage-tool')).toBeNull();
  expect(screen.queryByText('client-config.edit-settings')).toBeNull();
  expect(screen.queryByText('client-config.connections-title')).toBeNull();
});

async function openSettings(name: string) {
  fireEvent.keyDown(row(name).getByRole('button', { name: 'client-config.tool-more' }), {
    key: 'Enter',
  });
  fireEvent.click(
    await screen.findByRole('menuitem', { name: 'client-config.tool-view-settings' }),
  );
  return within(await screen.findByRole('dialog'));
}

it('shows proposed settings for an unconnected tool without writing its configuration', async () => {
  mount();
  const settings = await openSettings('Qwen Code');
  await settings.findByText('client-config.tool-planned-config');
  expect(settings.getByText(`${baseUrl}/agent/qwen-code/v1`)).toBeTruthy();
  expect(settings.getByText(model)).toBeTruthy();
  expect(settings.queryByText('client-config.tool-current-config')).toBeNull();
  expect(settings.getAllByRole('term').map((term) => term.textContent)).toEqual(
    settingsFieldLabels,
  );
  expect(settings.getByText('client-config.tool-field-unavailable')).toBeTruthy();
  expect(gateway.connectionProfiles.save).not.toHaveBeenCalled();
  expect(gateway.connectionProfiles.preview).not.toHaveBeenCalled();
  expect(gateway.connectionProfiles.mutate).not.toHaveBeenCalled();
});

it('shows applied profile settings and locations from the owner', async () => {
  const id = 'applied-gemini';
  const profileUrl = 'https://gateway.example.test/gemini';
  const profileModel = 'gemini-custom';
  const configPath = '/test/gemini/.env';
  const additionalConfigPath = '/test/gemini/settings.json';
  gateway.connectionProfiles.list.mockResolvedValue([
    {
      id,
      client: 'gemini-cli',
      name: 'My Gemini connection',
      baseUrl: profileUrl,
      activateModel: profileModel,
      applied: true,
    },
  ]);
  gateway.connectionProfiles.preview.mockResolvedValue({ configPath, additionalConfigPath });
  mount();
  expect(gateway.connectionProfiles.preview).not.toHaveBeenCalled();
  const settings = await openSettings('Gemini CLI');
  await settings.findByText(configPath);
  expect(settings.getByText('client-config.tool-current-config')).toBeTruthy();
  expect(settings.queryByText('My Gemini connection')).toBeNull();
  expect(settings.getByText(profileUrl)).toBeTruthy();
  expect(settings.getByText(profileModel)).toBeTruthy();
  expect(settings.getByText(additionalConfigPath)).toBeTruthy();
  expect(settings.getAllByRole('term').map((term) => term.textContent)).toEqual(
    settingsFieldLabels,
  );
  expect(settings.queryByText(baseUrl)).toBeNull();
  expect(gateway.connectionProfiles.preview).toHaveBeenCalledExactlyOnceWith({
    id,
    action: 'remove',
  });
  expect(gateway.connectionProfiles.mutate).not.toHaveBeenCalled();
});

it('shows the same connection fields for native tools without loading raw settings', async () => {
  const configPath = '/test/codex/config.toml';
  const nativeModel = 'native-codex';
  const nativeAddress = 'http://localhost:8045/v1';
  gateway.agentTools.status.mockImplementation(async ({ tool }) => ({
    isConfigured: tool === 'codex',
    exists: tool === 'codex',
    configPath,
    currentBaseUrl: nativeAddress,
    model: nativeModel,
  }));
  const content = 'raw-native-settings';
  gateway.agentTools.preview.mockResolvedValue({ configPath, content });
  mount();
  const settings = await openSettings('Codex');
  expect(await settings.findByText(nativeAddress)).toBeTruthy();
  expect(settings.getByText(nativeModel)).toBeTruthy();
  expect(settings.getByText(configPath)).toBeTruthy();
  expect(settings.getAllByRole('term').map((term) => term.textContent)).toEqual(
    settingsFieldLabels,
  );
  expect(settings.queryByText(content)).toBeNull();
  expect(settings.queryByText('client-config.tool-planned-config')).toBeNull();
  expect(gateway.agentTools.preview).not.toHaveBeenCalled();
});

it('keeps unavailable native values in the same layout without substituting gateway defaults', async () => {
  const configPath = '/test/hermes/config.yaml';
  gateway.clientConfig.status.mockImplementation(async ({ client }) => ({
    exists: client === 'hermes',
    configPath,
  }));
  gateway.clientConfig.preview.mockResolvedValue({ changed: true, baseUrl: null });
  mount();
  const settings = await openSettings('Hermes');
  expect(await settings.findByText(configPath)).toBeTruthy();
  expect(settings.getByText('client-config.tool-current-config')).toBeTruthy();
  expect(settings.getAllByRole('term').map((term) => term.textContent)).toEqual(
    settingsFieldLabels,
  );
  expect(settings.getAllByText('client-config.tool-field-unavailable')).toHaveLength(2);
  expect(settings.queryByText(baseUrl)).toBeNull();
  expect(settings.queryByText(model)).toBeNull();
});

async function connect(name: string) {
  const button = row(name).getByRole('button', { name: 'client-config.tool-connect' });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  fireEvent.click(button);
}

it('connects and disconnects OpenCode with the existing native owner', async () => {
  let connected = false;
  gateway.openCodeStatus.mockImplementation(async () => ({ isConfigured: connected }));
  gateway.syncOpenCode.mockImplementation(async () => {
    connected = true;
  });
  gateway.clearOpenCode.mockImplementation(async () => {
    connected = false;
  });
  mount(false);
  await connect('OpenCode');
  expect(gateway.syncOpenCode).toHaveBeenCalledWith({
    baseUrl,
    models: [{ id: model }],
    syncAccounts: false,
  });
  fireEvent.click(
    await row('OpenCode').findByRole('button', { name: 'client-config.tool-disconnect' }),
  );
  await waitFor(() =>
    expect(gateway.clearOpenCode).toHaveBeenCalledExactlyOnceWith({ baseUrl, clearLegacy: false }),
  );
  await row('OpenCode').findByRole('button', { name: 'client-config.tool-connect' });
});

it('exports OpenCode plugin accounts only when selected in the tool row', async () => {
  mount(false);
  const checkbox = await row('OpenCode').findByRole('checkbox', {
    name: 'proxy.open-code.sync-accounts',
  });
  expect(checkbox.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(checkbox);
  await connect('OpenCode');
  expect(gateway.syncOpenCode).toHaveBeenCalledExactlyOnceWith({
    baseUrl,
    models: [{ id: model }],
    syncAccounts: true,
  });
});

it('writes only the selected Factory Droid custom models', async () => {
  const claude = 'claude-sonnet-4-6';
  mount(true, true, [model, claude]);
  const droid = row('Factory Droid');
  fireEvent.click(droid.getByText('proxy.open-code.select-models'));
  const checkbox = droid.getByRole('checkbox', { name: model });
  fireEvent.click(checkbox);
  await connect('Factory Droid');
  expect(gateway.connectionProfiles.save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ client: 'droid', models: [claude], activateModel: null }),
  );
});

it('opens model requests for the configured tool starting after the write', async () => {
  let connected = false;
  let finishedAt = 0;
  gateway.agentTools.status.mockImplementation(async ({ tool }) => ({
    isConfigured: tool === 'codex' && connected,
  }));
  gateway.agentTools.configure.mockImplementation(async () => {
    connected = true;
    finishedAt = Date.now();
  });
  mount();
  expect(row('Codex').queryByRole('link', { name: 'client-config.tool-traffic-link' })).toBeNull();
  const connectButton = row('Codex').getByRole('button', { name: 'client-config.tool-connect' });
  await waitFor(() => expect(connectButton).toHaveProperty('disabled', false));
  await act(async () => {
    fireEvent.click(connectButton);
  });
  const link = await row('Codex').findByRole('link', { name: 'client-config.tool-traffic-link' });
  const url = new URL(link.getAttribute('href') ?? '', baseUrl);
  expect(url.pathname).toBe('/traffic');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    view: 'requests',
    tab: 'model',
    page: '0',
    search: '',
    client: 'codex',
    from: expect.any(String),
  });
  expect(Number(url.searchParams.get('from'))).toBeGreaterThanOrEqual(finishedAt);
  expect(Number(url.searchParams.get('from'))).toBeLessThanOrEqual(Date.now());
  expect(row('Codex').getByText('client-config.connection-unverified')).toBeTruthy();
  expect(
    row('Claude Code').queryByRole('link', { name: 'client-config.tool-traffic-link' }),
  ).toBeNull();
});

it('shows recent traffic without guessing a client that audit does not recognize', async () => {
  gateway.dsh.preview.mockResolvedValue({ sourceHash: hash, baseUrl });
  const earliest = Date.now() - 60 * 60_000;
  mount();
  const link = await row('DSH').findByRole('link', { name: 'client-config.tool-traffic-link' });
  const params = new URL(link.getAttribute('href') ?? '', baseUrl).searchParams;
  expect(params.has('client')).toBe(false);
  expect(Number(params.get('from'))).toBeGreaterThanOrEqual(earliest);
  expect(Number(params.get('from'))).toBeLessThanOrEqual(Date.now() - 60 * 60_000);
  expect(row('DSH').getByText('client-config.tool-traffic-client-unknown')).toBeTruthy();
});

it('filters recent traffic for a DSH connection saved with the tool address', async () => {
  gateway.dsh.preview.mockResolvedValue({ sourceHash: hash, baseUrl: `${baseUrl}/agent/dsh/v1` });
  mount();
  const link = await row('DSH').findByRole('link', { name: 'client-config.tool-traffic-link' });
  const params = new URL(link.getAttribute('href') ?? '', baseUrl).searchParams;
  expect(params.get('client')).toBe('dsh');
});

it('directs a configured tool to Gateway settings when Traffic recording is off', async () => {
  gateway.openCodeStatus.mockResolvedValue({ isConfigured: true, models: [] });
  mount(true, false);
  const tool = row('OpenCode');
  expect(await tool.findByText('client-config.tool-traffic-audit-disabled')).toBeTruthy();
  expect(tool.queryByRole('link', { name: 'client-config.tool-traffic-link' })).toBeNull();
  expect(tool.getByRole('link', { name: 'proxy.workspace.settings' }).getAttribute('href')).toBe(
    '/proxy?view=settings',
  );
});

it('confirms before replacing a different Codex provider', async () => {
  gateway.agentTools.status.mockImplementation(async ({ tool }) => ({
    isConfigured: false,
    currentBaseUrl: tool === 'codex' ? 'https://other.test' : null,
  }));
  mount();
  await connect('Codex');
  const dialog = await screen.findByRole('dialog');
  expect(gateway.agentTools.configure).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'agent-tools.confirm' }));
  await waitFor(() =>
    expect(gateway.agentTools.configure).toHaveBeenCalledExactlyOnceWith({
      tool: 'codex',
      baseUrl,
      model,
    }),
  );
});

it.each([
  { tool: 'hermes' },
  { tool: 'openclaw', installedVersion: '2026.7.749', configVersion: 'v1' },
  { tool: 'openclaw', installedVersion: '2026.8.1', configVersion: 'v2' },
  { tool: 'openclaw', installedVersion: '2.0.0-beta.1', configVersion: 'v2' },
  { tool: 'openclaw', installedVersion: null, configVersion: 'v2' },
  { tool: 'dsh' },
] as const)('sets up $tool ($installedVersion) with a checked native write', async (entry) => {
  const { tool } = entry;
  if (tool === 'openclaw') {
    gateway.clientConfig.status.mockResolvedValue({
      exists: false,
      version: entry.installedVersion,
    });
  }
  mount();
  const names = { hermes: 'Hermes', openclaw: 'OpenClaw', dsh: 'DSH' };
  await connect(names[tool]);
  const scopedUrl = `${baseUrl}/agent/${tool}/v1`;
  await waitFor(() => {
    if (tool === 'dsh') {
      expect(gateway.dsh.sync).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          profile: 'web',
          baseUrl: scopedUrl,
          activateModel: model,
          expectedSourceHash: hash,
        }),
      );
    } else {
      expect(gateway.clientConfig.mutate).toHaveBeenCalledExactlyOnceWith({
        plan: {
          action: 'sync',
          client: tool,
          baseUrl: scopedUrl,
          activateModel: model,
          models: [model],
          ...(tool === 'openclaw'
            ? { version: entry.configVersion, modelsMode: 'merge' }
            : { discoverModels: true }),
        },
        expectedSourceHash: hash,
      });
    }
  });
});

it('reuses an existing default profile and disconnects through the same row', async () => {
  const id = 'test-profile';
  const revision = 'b'.repeat(64);
  let applied = false;
  gateway.connectionProfiles.list.mockImplementation(async () => [
    {
      id,
      revision,
      client: 'pi',
      name: 'Local gateway (localhost:8045)',
      baseUrl,
      applied,
    },
  ]);
  gateway.connectionProfiles.mutate.mockImplementation(async ({ action }) => {
    applied = action === 'apply';
  });
  mount();
  await connect('Pi');
  expect(gateway.connectionProfiles.save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      id,
      expectedRevision: revision,
      client: 'pi',
      baseUrl: `${baseUrl}/agent/pi/v1`,
      models: [model],
      credentialSource: 'manager-default',
    }),
  );
  fireEvent.click(await row('Pi').findByRole('button', { name: 'client-config.tool-disconnect' }));
  await waitFor(() =>
    expect(gateway.connectionProfiles.mutate.mock.calls).toEqual([
      [{ id, action: 'apply', expectedSourceHash: hash }],
      [{ id, action: 'remove', expectedSourceHash: hash }],
    ]),
  );
});

it('connects Grok Build using the local gateway Responses profile', async () => {
  mount();
  await connect('Grok Build');
  expect(gateway.connectionProfiles.save).toHaveBeenCalledExactlyOnceWith({
    client: 'grok-build',
    name: 'Local gateway (localhost:8045)',
    baseUrl,
    protocol: 'openai-responses',
    sdk: null,
    models: [model],
    activateModel: model,
    version: null,
    discoverModels: false,
    dshProfile: null,
    credentialSource: 'manager-default',
  });
  await waitFor(() =>
    expect(gateway.connectionProfiles.mutate).toHaveBeenCalledExactlyOnceWith({
      id: 'test-profile',
      action: 'apply',
      expectedSourceHash: hash,
    }),
  );
});

it('connects both initialized DSH profiles through the scoped gateway', async () => {
  gateway.dsh.status.mockResolvedValue({ exists: true });
  mount();
  await connect('DSH');
  await waitFor(() => expect(gateway.dsh.sync).toHaveBeenCalledTimes(2));
  expect(gateway.dsh.sync.mock.calls.map(([plan]) => [plan.profile, plan.baseUrl])).toEqual([
    ['web', `${baseUrl}/agent/dsh/v1`],
    ['desktop', `${baseUrl}/agent/dsh/v1`],
  ]);
});

it('connects a remaining DSH profile without rewriting the existing connection', async () => {
  gateway.dsh.status.mockResolvedValue({ exists: true });
  gateway.dsh.preview.mockImplementation(async ({ profile, action }) => ({
    sourceHash: hash,
    baseUrl: action === 'remove' && profile === 'web' ? baseUrl : null,
  }));
  mount();
  await row('DSH').findByRole('button', { name: 'client-config.tool-disconnect' });
  fireEvent.keyDown(row('DSH').getByRole('button', { name: 'client-config.tool-more' }), {
    key: 'Enter',
  });
  fireEvent.click(
    await screen.findByRole('menuitem', { name: 'client-config.tool-connect-remaining' }),
  );
  await waitFor(() =>
    expect(gateway.dsh.sync).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ profile: 'desktop' }),
    ),
  );
  expect(gateway.dsh.remove).not.toHaveBeenCalled();
});

it('removes the newly connected DSH profile if the following profile fails', async () => {
  gateway.dsh.status.mockResolvedValue({ exists: true });
  gateway.dsh.sync.mockImplementation(async ({ profile }) => {
    if (profile === 'desktop') {
      throw { data: { dshCode: 'write-failed' } };
    }
  });
  mount();
  await connect('DSH');
  expect(await row('DSH').findByText('client-config.config-write-failed')).toBeTruthy();
  expect(gateway.dsh.remove).toHaveBeenCalledExactlyOnceWith({
    profile: 'web',
    expectedSourceHash: hash,
  });
});

it('disconnects a previously applied custom connection without replacing its settings', async () => {
  gateway.connectionProfiles.list.mockResolvedValue([
    { id: 'previous', client: 'hermes', name: 'Private preset', applied: true },
  ]);
  mount();
  fireEvent.click(
    await row('Hermes').findByRole('button', { name: 'client-config.tool-disconnect' }),
  );
  await waitFor(() =>
    expect(gateway.connectionProfiles.mutate).toHaveBeenCalledExactlyOnceWith({
      id: 'previous',
      action: 'remove',
      expectedSourceHash: hash,
    }),
  );
  expect(gateway.connectionProfiles.save).not.toHaveBeenCalled();
  expect(gateway.clientConfig.mutate).not.toHaveBeenCalled();
});

it('keeps whole-file backup restoration behind confirmation', async () => {
  gateway.agentTools.status.mockImplementation(async ({ tool }) => ({
    isConfigured: false,
    hasBackup: tool === 'codex',
  }));
  mount();
  const menu = await row('Codex').findByRole('button', { name: 'client-config.tool-more' });
  fireEvent.keyDown(menu, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'agent-tools.restore' }));
  expect(gateway.agentTools.restore).not.toHaveBeenCalled();
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'agent-tools.confirm' }),
  );
  await waitFor(() =>
    expect(gateway.agentTools.restore).toHaveBeenCalledExactlyOnceWith({ tool: 'codex' }),
  );
});
