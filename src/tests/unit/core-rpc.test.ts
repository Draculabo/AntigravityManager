import { agentToolsOwner } from '@/modules/proxy-gateway/agent-tools/agent-tools.owner';
import { auditFileOwner } from '@/modules/proxy-gateway/audit/audit-file-owner.service';
import { ipcCaptureOwner } from '@/modules/proxy-gateway/audit/ipc-capture-owner';
import { createIpcCaptureOwner } from '@/modules/proxy-gateway/audit/ipc-capture-owner';
import { createRemoteIpcAuditRecorder } from '@/modules/proxy-gateway/audit/remote-ipc-audit-recorder';
import { getTrafficAuditRequestContext } from '@/modules/proxy-gateway/audit/traffic-audit-context';
import { serializeAuditError } from '@/modules/proxy-gateway/audit/audit-parent-metadata';
import { createThoughtSessionKey } from '@/modules/proxy-gateway/audit/traffic-audit-http-metadata';
import type { TrafficAuditService } from '@/modules/proxy-gateway/audit/traffic-audit.service';
import { auditOwner } from '@/modules/proxy-gateway/audit/audit-owner.service';
import { auditCurlOwner } from '@/modules/proxy-gateway/traffic-monitor/audit-curl-owner.service';
import { thoughtOwner } from '@/modules/proxy-gateway/thought-store/thought-owner.service';
import { openCodeOwner } from '@/modules/proxy-gateway/opencode-sync/opencode-owner.service';
import { localAccountOwner } from '@/modules/account/services/local-account-owner.service';
import fs from 'node:fs/promises';
import http from 'node:http';
import Fastify from 'fastify';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManagementServer } from '@/core/management/server';
import { ManagementClient, ServiceNotRunningError } from '@/core/management/client';
import { CoreRpcClient } from '@/core/rpc/client';
import { registerCoreRpcRoutes } from '@/core/rpc/server';
import { IPC_CAPTURE_HEADER } from '@/modules/proxy-gateway/audit/ipc-capture.schema';
import { CoreRpcTransportError, createLocalRpcFetch } from '@/core/rpc/local-fetch';
import { PLAYGROUND_RPC_MAX_REQUEST_BYTES } from '@/modules/proxy-gateway/playground/playground.schema';
import { createCoreRpcOperations, type CoreRpcOperations } from '@/core/rpc/router';
import { CoreService, type CoreStatus, type CoreDependencies } from '@/core/core-service';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { AgentToolsService } from '@/modules/proxy-gateway/agent-tools/agent-tools.service';
import { selectAgentToolsAdapter } from '@/modules/proxy-gateway/ipc/agent-tools-adapter';
import { gatewayRouter } from '@/modules/proxy-gateway/ipc/router';
import { createRouterClient, ORPCError } from '@orpc/server';
import { CloudAccountSwitchError } from '@/modules/cloud-account/services/cloud-account-switch.error';
import {
  CloudSwitchDiagnosticSchema,
  type CloudSwitchDiagnostic,
} from '@/modules/cloud-account/services/operation-diagnostic.schema';
import { runCli } from '@/cli/app';
import { readDiagnosticLogs } from '@/modules/app-shell/diagnostic-logs/read-logs';
import { LOG_SOURCE_MAX_BYTES } from '@/modules/app-shell/diagnostic-logs/schema';

const closeables: Array<{ close(): Promise<void> }> = [];
const directories: string[] = [];

async function endpoint(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agm-rpc-'));
  directories.push(directory);
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\agm-rpc-${path.basename(directory)}`
    : path.join(directory, 'core.sock');
}

afterEach(async () => {
  selectAgentToolsAdapter({ mode: 'desktop-embedded' });
  await Promise.all(closeables.splice(0).map((server) => server.close()));
  await Promise.all(
    directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })),
  );
});

const account = {
  id: '11111111-1111-4111-8111-111111111111',
  provider: 'google' as const,
  email: 'example@example.com',
  name: 'Example',
  avatarUrl: null,
  status: 'active' as const,
  lastUsed: 42,
  quota: { subscriptionTier: 'pro', modelCount: 2 },
};

const accountView = {
  id: account.id,
  provider: account.provider,
  email: account.email,
  name: account.name,
  quota: { models: { gemini: { percentage: 50, resetTime: 'later' } } },
  created_at: 1,
  last_used: 42,
  is_active: true,
  is_active_classic: true,
  proxy_configured: false,
};

const deviceProfile = {
  machineId: 'machine',
  macMachineId: 'mac',
  devDeviceId: 'device',
  sqmId: '{SQM}',
};

function operations(): CoreRpcOperations {
  return {
    playground: { execute: vi.fn(), compare: vi.fn() },
    diagnosticLogs: vi.fn(),
    errorDiagnostics: {
      status: vi.fn(),
      query: vi.fn(),
      open: vi.fn(),
      readContent: vi.fn(),
      closeContent: vi.fn(),
      clear: vi.fn(),
    },
    errorReporting: { setEnabled: vi.fn() },
    ipcCapture: ipcCaptureOwner,
    auditFile: auditFileOwner,
    audit: auditOwner,
    thought: thoughtOwner,
    auditCurl: auditCurlOwner,
    openCode: openCodeOwner,
    userTokens: {
      list: vi.fn(),
      filterOptions: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      rotate: vi.fn(),
    },
    agentTools: agentToolsOwner,
    localAccount: localAccountOwner,
    accountAlertPolicy: { read: vi.fn(), update: vi.fn() },
    serviceConfig: {
      read: vi.fn(),
      update: vi.fn(),
      writeSecret: vi.fn(),
      revealSecret: vi.fn(),
      generateKey: vi.fn(),
    },
    localImport: {
      preview: vi.fn(),
      confirm: vi.fn(),
      discard: vi.fn(),
      getPostImportStatus: vi.fn(),
    },
    importCloudAccountCredential: vi.fn(),
    accountSwitchStatus: vi.fn(),
    accountEvents: () => ({ epoch: '11111111-1111-4111-8111-111111111111', latest: 0, events: [] }),
    monitor: {
      getAutoSwitchEnabled: () => false,
      setAutoSwitchEnabled: async () => {},
      getAutoSwitchModelsConfig: () => ({}),
      setAutoSwitchModelsConfig: async () => {},
      forcePoll: async () => {},
      getWeeklyWarmupConfig: () => ({ enabled: false, groups: ['claude', 'gemini'] }),
      setWeeklyWarmupConfig: async () => {},
    },
    accountFileImport: vi.fn(async () => ({
      imported: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    })),
    accountFileExport: vi.fn(async () => ({ status: 'saved' as const })),
    accountSwitch: vi.fn(async () => ({ success: true as const })),
    accountProfileGet: vi.fn(async () => ({ history: [], boundProfile: deviceProfile })),
    accountProfilePreview: vi.fn(async () => deviceProfile),
    accountProfileBind: vi.fn(async () => deviceProfile),
    accountProfileBindPayload: vi.fn(async () => deviceProfile),
    accountProfileRestoreRevision: vi.fn(async () => deviceProfile),
    accountProfileRestoreBaseline: vi.fn(async () => deviceProfile),
    accountProfileDeleteRevision: vi.fn(async () => ({ success: true as const })),
    gatewayStatus: vi.fn(async () => ({
      running: true,
      port: 8045,
      base_url: 'http://localhost:8045',
      active_accounts: 1,
    })),
    contextCacheStatus: vi.fn(() => ({
      enabled: true,
      stats: {
        activeEntries: 1,
        creationFailures: 0,
        creations: 2,
        hits: 3,
        invalidations: 0,
        lookups: 4,
      },
    })),
    accountSummaries: vi.fn(async () => [account]),
    accountViews: vi.fn(async () => [accountView]),
    accountSecurityStatus: vi.fn(() => ({
      state: 'secure' as const,
      masterKeySource: 'keytar' as const,
    })),
    accountValidationUrl: vi.fn(async () => ({ url: 'https://accounts.google.com/verify?id=1' })),
    accountRefreshQuota: vi.fn(async () => accountView),
    accountManualWarmup: vi.fn(async () => ({ succeeded: 1, failed: 1 })),
    accountClearServiceDisabled: vi.fn(),
    accountSyncFromIde: vi.fn(async () => accountView),
    accountSetProxy: vi.fn(async () => ({ success: true as const })),
    accountSetRouting: vi.fn(async () => ({ success: true as const })),
    accountProjectId: {
      getAccountProjectId: vi.fn(async () => ({ projectId: null })),
      setAccountProjectId: vi.fn(async (input) => ({ projectId: input.projectId })),
      fetchAccountProjectId: vi.fn(async () => ({ projectId: 'discovered-project' })),
    },
    accountDelete: vi.fn(async () => ({ success: true as const })),
    oauthClientList: vi.fn(() => [
      {
        key: 'test-client',
        label: 'Test Client',
        client_id: 'test-client-id',
        is_active: true,
        is_builtin: false,
      },
    ]),
    oauthClientActive: vi.fn(() => ({ client_key: 'test-client' })),
    oauthClientSet: vi.fn(() => ({ success: true as const })),
    gatewayStart: vi.fn(async (port) => ({
      success: true as const,
      port,
      base_url: `http://localhost:${port}`,
    })),
    gatewayStop: vi.fn(async () => ({ success: true as const })),
    gatewayManualStart: vi.fn(),
    gatewayManualStop: vi.fn(),
    gatewayRetrySaveChoice: vi.fn(),
    clientConfig: { status: vi.fn(), preview: vi.fn(), mutate: vi.fn() },
    connectionProfiles: {
      list: vi.fn(),
      save: vi.fn(),
      preview: vi.fn(),
      mutate: vi.fn(),
      delete: vi.fn(),
    },
  };
}

it('transports shareable and sanitized mixed core logs within the private pipe response cap', async () => {
  const socketPath = await endpoint();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agm-log-rpc-'));
  directories.push(dir);
  const until = Date.now();
  const date = new Date(until);
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const raw = `[${date.toISOString()}] [ERROR] private@example.invalid {"code":"ECONNRESET","status":502,"prompt":"synthetic-private-prompt"}\n`;
  const diagnostic = 'Proxy could not start on port 8045 (EADDRINUSE)';
  await fs.writeFile(path.join(dir, `core-${day}.log`), raw.repeat(12000));
  await fs.writeFile(
    path.join(dir, `core-diagnostic-${day}.log`),
    `[${date.toISOString()}] [WARN] ${diagnostic}\n`,
  );
  const rpc = operations();
  rpc.diagnosticLogs = (time) => readDiagnosticLogs('core', time, dir);
  const server = new ManagementServer({
    endpoint: socketPath,
    getStatus: () => ({
      state: 'running',
      pid: process.pid,
      gateway: { running: false, port: null },
    }),
    shutdown: async () => {},
    onShutdownError: vi.fn(),
    rpc,
  });
  closeables.push(server);
  await server.start();
  const result = await new CoreRpcClient(socketPath).diagnosticLogs(until);
  expect(result.role).toBe('core');
  expect(result.truncated).toBe(true);
  expect(result.records).toBeGreaterThan(0);
  expect(result.text).not.toMatch(/private@example|synthetic-private-prompt/);
  expect(result.text).toContain(diagnostic);
  expect(result.text).toContain('{"code":"ECONNRESET","status":502}');
  expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(LOG_SOURCE_MAX_BYTES);
});

it('imports a pasted Google credential through the selected profile owner', async () => {
  const socketPath = await endpoint();
  const importCredential = vi.fn(async () => ({
    status: 'added' as const,
    email: 'imported@example.test',
  }));
  const server = new ManagementServer({
    endpoint: socketPath,
    getStatus: () => ({
      state: 'running',
      pid: process.pid,
      gateway: { running: false, port: null },
    }),
    shutdown: async () => {},
    onShutdownError: vi.fn(),
    rpc: { ...operations(), importCloudAccountCredential: importCredential },
  });
  closeables.push(server);
  await server.start();

  const input = { refreshToken: 'dummy-refresh-core', oauthClientKey: 'test-client' };
  expect(await new CoreRpcClient(socketPath).importCloudAccountCredential(input)).toEqual({
    status: 'added',
    email: 'imported@example.test',
  });
  expect(importCredential).toHaveBeenCalledExactlyOnceWith(input);
});

describe('core application RPC', () => {
  it('cancels a Playground execution across the private owner transport', async () => {
    const socketPath = await endpoint();
    const rpc = operations();
    const controller = new AbortController();
    let markStarted!: () => void;
    let markAborted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const aborted = new Promise<void>((resolve) => {
      markAborted = resolve;
    });
    rpc.playground.execute = async (input, signal) => {
      markStarted();
      await new Promise<void>((resolve) => {
        const finish = () => {
          markAborted();
          resolve();
        };
        signal?.addEventListener('abort', finish, { once: true });
        if (signal?.aborted) {
          finish();
        }
      });
      return {
        success: false,
        content: '',
        model: input.model,
        durationMs: 0,
        status: 500,
        error: 'Cancelled',
      };
    };
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({
        state: 'running',
        pid: process.pid,
        gateway: { running: true, port: 8045 },
      }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();
    const client = new CoreRpcClient(socketPath);
    const pending = client.playground.execute(
      { model: 'gemini-3-flash', prompt: 'Hi' },
      controller.signal,
    );
    const handled = pending.catch((error: unknown) => error);
    try {
      await started;
      controller.abort();
      await expect(handled).resolves.toBeInstanceOf(Error);
      await aborted;
    } finally {
      controller.abort();
      await handled;
    }
  }, 10_000);

  it('configures and restores tools from CLI and the desktop adapter over real private RPC', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'agm-tool-rpc-'));
    directories.push(home);
    const service = new AgentToolsService({
      home,
      env: { CLAUDE_CONFIG_DIR: undefined, CODEX_HOME: undefined },
      key: async () => 'fixture-private-key',
      ensureReviewRoute: async () => {},
      detect: async () => ({ installed: true, version: '1.2.3' }),
    });
    const rpc = operations();
    rpc.agentTools = service;
    const socketPath = await endpoint();
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({
        state: 'running',
        pid: process.pid,
        gateway: { running: false, port: null },
      }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();
    const client = new CoreRpcClient(socketPath);
    const output = { stdout: vi.fn(), stderr: vi.fn() };
    const launcher = { start: vi.fn(), stop: vi.fn(), status: vi.fn() };
    const baseUrl = 'http://127.0.0.1:8045/v1';
    expect(
      await runCli(
        ['tools', 'configure', 'codex', '--base-url', baseUrl, '--model', 'gemini-3.1-pro-high'],
        launcher,
        output,
        undefined,
        undefined,
        client,
      ),
    ).toBe(0);
    expect((await client.agentTools.status('codex', baseUrl)).isSynced).toBe(true);
    expect(await fs.readFile(path.join(home, '.codex/config.toml'), 'utf8')).toContain(
      'antigravity_manager',
    );
    selectAgentToolsAdapter({ mode: 'standalone-core', client });
    const renderer = createRouterClient(gatewayRouter);
    expect(
      await renderer.agentTools.configure({
        tool: 'claude',
        baseUrl,
        model: 'claude-sonnet-4-6-thinking',
      }),
    ).toEqual({ configPath: path.join(home, '.claude/settings.json'), restartRequired: true });
    const preview = await renderer.agentTools.preview({ tool: 'claude' });
    expect(preview.content).not.toContain('fixture-private-key');
    expect((await renderer.agentTools.status({ tool: 'claude', baseUrl })).isSynced).toBe(true);
    await renderer.agentTools.restore({ tool: 'claude' });
    await client.agentTools.restore('codex');
    await expect(fs.access(path.join(home, '.claude/settings.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(fs.access(path.join(home, '.codex/config.toml'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await server.close();
    await expect(
      renderer.agentTools.configure({ tool: 'claude', baseUrl, model: 'model' }),
    ).rejects.toThrow('Could not update the tool settings');
    await expect(fs.access(path.join(home, '.claude/settings.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  }, 15000);
  it('streams large IPC capture and carries owner context over the real private endpoint', async () => {
    const captured: string[] = [];
    const sessionId = 'pipe-session' + '你好'.repeat(3000);
    const model = 'nested-model' + '\\"'.repeat(2000);
    const start = vi.fn<TrafficAuditService['startParent']>(() => ({
      id: 'private-parent',
      startedAt: 1,
      trafficClass: 'ipc',
    }));
    const finish = vi.fn();
    const owner = createIpcCaptureOwner({
      startParent: start,
      completeParent: finish,
      beginPreparedParentPayload: () => ({
        append: async (data) => {
          captured.push(data);
          return true;
        },
        finish: async () => {},
      }),
    });
    const rpc = operations();
    rpc.ipcCapture = owner;
    rpc.contextCacheStatus = () => {
      expect(getTrafficAuditRequestContext()?.parent?.id).toBe('private-parent');
      expect(getTrafficAuditRequestContext()?.thoughtSessionKey).toBe(
        createThoughtSessionKey({}, sessionId),
      );
      return {
        enabled: false,
        stats: {
          activeEntries: 0,
          creationFailures: 0,
          creations: 0,
          hits: 0,
          invalidations: 0,
          lookups: 0,
        },
      };
    };
    const socketPath = await endpoint();
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({ state: 'running', pid: 123, gateway: { running: false, port: null } }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();
    const client = new CoreRpcClient(socketPath);
    const text = '\\"你好'.repeat(30_000);
    const recorder = createRemoteIpcAuditRecorder(client);
    await expect(
      recorder.run(
        ['cloud', 'refresh'],
        { sessionId, request: { model }, text, access_token: 'secret' },
        async () => {
          await client.contextCacheStatus();
          return { output: text };
        },
      ),
    ).resolves.toEqual({ output: text });
    expect(captured.join('')).not.toContain('secret');
    expect(captured.join('')).toContain('[REDACTED]');
    expect(finish).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]?.[0]).toMatchObject({ sessionId, model });
    const failure = new Error('long failure ' + 'trace'.repeat(2000));
    failure.stack = 'complete stack ' + 'stack'.repeat(4000);
    await expect(
      recorder.run(['cloud', 'failure'], null, () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(finish.mock.calls[1]?.[1]).toMatchObject({
      errorSummary: serializeAuditError(failure),
      outcome: 'internal_error',
      status: 500,
    });
    owner.closeAdmission();
    await owner.drain();
  });
  it('drains disconnected captures after their admitted business work completes', async () => {
    const completeParent = vi.fn();
    const owner = createIpcCaptureOwner({
      startParent: () => ({ id: 'disconnected-parent', startedAt: 1, trafficClass: 'ipc' }),
      completeParent,
      beginPreparedParentPayload: () => ({
        append: async () => true,
        finish: async () => {},
      }),
    });
    const capability = (
      await owner.begin({
        path: 'cloud/list',
        sessionId: null,
        model: null,
      })
    ).capability;
    const rpc = operations();
    rpc.ipcCapture = owner;
    const entered = Promise.withResolvers<void>();
    const result = Promise.withResolvers<Awaited<ReturnType<CoreRpcOperations['gatewayStatus']>>>();
    rpc.gatewayStatus = () => {
      entered.resolve();
      return result.promise;
    };
    const server = Fastify();
    closeables.push(server);
    const disconnected = Promise.withResolvers<void>();
    server.addHook('onRequest', async (_request, reply) => {
      reply.raw.once('close', disconnected.resolve);
    });
    registerCoreRpcRoutes(
      server,
      () => ({ state: 'running', pid: 123, gateway: { running: false, port: null } }),
      () => false,
      rpc,
    );
    const socketPath = await endpoint();
    await server.listen({ path: socketPath });
    const request = http.request({
      socketPath,
      path: '/rpc/gatewayStatus',
      method: 'POST',
      headers: { [IPC_CAPTURE_HEADER]: capability.epoch + '.' + capability.token },
    });
    request.on('error', () => {});
    request.end();
    try {
      await entered.promise;
      request.destroy();
      await disconnected.promise;
      owner.closeAdmission();
      let drained = false;
      const draining = owner.drain().then(() => {
        drained = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(drained).toBe(false);
      result.resolve({
        running: false,
        port: 8045,
        base_url: 'http://localhost:8045',
        active_accounts: 0,
      });
      await draining;
      expect(completeParent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'disconnected-parent' }),
        expect.objectContaining({ outcome: 'internal_error', status: 500 }),
      );
    } finally {
      request.destroy();
      result.resolve({
        running: false,
        port: 8045,
        base_url: 'http://localhost:8045',
        active_accounts: 0,
      });
    }
  });
  it('round trips typed operations over the private management endpoint', async () => {
    const socketPath = await endpoint();
    const rpc = operations();
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({ state: 'running', pid: 123, gateway: { running: true, port: 8045 } }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();

    const client = new CoreRpcClient(socketPath);
    expect(await client.ping()).toBe('pong');
    expect(await client.gatewayStatus()).toEqual(await rpc.gatewayStatus());
    expect(await client.contextCacheStatus()).toEqual(rpc.contextCacheStatus());
    expect(await client.accountSummaries()).toEqual([account]);
    expect(await client.accountViews()).toEqual([accountView]);
    const agyPreview = {
      sessionId: '11111111-1111-4111-8111-111111111111',
      expiresAt: 60_000,
      accounts: [],
      validationFailures: [],
      discoveryFailures: [],
      merged: [],
      sourceSummaries: [
        {
          id: 'antigravity-agy-file' as const,
          candidateCount: 1,
          failureCount: 0,
          inspectedLocations: 1,
        },
      ],
      duplicateCount: 0,
      emailCollisionGroups: [],
    };
    vi.mocked(rpc.localImport.preview).mockResolvedValueOnce(agyPreview);
    expect(await client.localImportPreview()).toEqual(agyPreview);
    expect(await client.accountSecurityStatus()).toEqual({
      state: 'secure',
      masterKeySource: 'keytar',
    });
    expect(await client.resolveAccountValidationUrl(account.id)).toBe(
      'https://accounts.google.com/verify?id=1',
    );
    expect(await client.refreshAccountQuota(account.id)).toEqual(accountView);
    expect(await client.syncFromIde('ide')).toEqual(accountView);
    expect(await client.switchCloudAccount(account.id, 'ide')).toBeUndefined();
    expect(rpc.accountSwitch).toHaveBeenCalledExactlyOnceWith(
      account.id,
      'ide',
      expect.stringMatching(/^[a-f0-9-]{36}$/),
    );
    expect(await client.getIdentityProfiles(account.id)).toEqual({
      history: [],
      boundProfile: deviceProfile,
    });
    expect(await client.previewIdentityProfile()).toEqual(deviceProfile);
    expect(await client.bindIdentityProfile(account.id, 'capture')).toEqual(deviceProfile);
    expect(await client.bindIdentityProfileWithPayload(account.id, deviceProfile)).toEqual(
      deviceProfile,
    );
    expect(await client.restoreIdentityProfileRevision(account.id, 'current')).toEqual(
      deviceProfile,
    );
    expect(await client.restoreBaselineProfile(account.id)).toEqual(deviceProfile);
    expect(await client.deleteIdentityProfileRevision(account.id, 'revision-1')).toBeUndefined();
    expect(rpc.accountProfileBind).toHaveBeenCalledWith(account.id, 'capture');
    expect(rpc.accountProfileBindPayload).toHaveBeenCalledWith(account.id, deviceProfile);
    expect(rpc.accountProfileRestoreRevision).toHaveBeenCalledWith(account.id, 'current');
    expect(rpc.accountProfileDeleteRevision).toHaveBeenCalledWith(account.id, 'revision-1');
    const proxyUrl = 'http://proxy-user:proxy-password@127.0.0.1:7890';
    expect(await client.setAccountProxy(account.id, proxyUrl)).toBeUndefined();
    expect(await client.setAccountProxy(account.id, null)).toBeUndefined();
    const routing = {
      accountId: account.id,
      proxyEnabled: true,
      proxyPriority: 50,
      proxyPriorityOverrides: { gemini: 10, claude: 90 },
    };
    expect(await client.setAccountRouting(routing)).toBeUndefined();
    expect(rpc.accountSetRouting).toHaveBeenCalledWith(routing);
    const project = { accountId: account.id, expectedProjectId: null };
    expect(await client.getAccountProjectId({ accountId: account.id })).toEqual({
      projectId: null,
    });
    expect(await client.setAccountProjectId({ ...project, projectId: 'manual-project' })).toEqual({
      projectId: 'manual-project',
    });
    expect(await client.fetchAccountProjectId(project)).toEqual({
      projectId: 'discovered-project',
    });
    expect(rpc.accountProjectId.setAccountProjectId).toHaveBeenCalledWith({
      ...project,
      projectId: 'manual-project',
    });
    expect(rpc.accountProjectId.fetchAccountProjectId).toHaveBeenCalledWith(project);
    expect(await client.deleteCloudAccount(account.id)).toBeUndefined();
    expect(rpc.accountSetProxy).toHaveBeenCalledWith(account.id, proxyUrl);
    expect(rpc.accountSetProxy).toHaveBeenCalledWith(account.id, null);
    expect(rpc.accountDelete).toHaveBeenCalledWith(account.id);
    expect(await client.listOAuthClients()).toEqual(rpc.oauthClientList());
    expect(await client.getActiveOAuthClient()).toBe('test-client');
    expect(await client.setActiveOAuthClient('test-client')).toBeUndefined();
    expect(rpc.oauthClientSet).toHaveBeenCalledWith('test-client');
    expect(JSON.stringify(await client.accountSummaries())).not.toMatch(
      /access_token|refresh_token|client_secret|tokenJson/,
    );
    expect(rpc.accountSummaries).toHaveBeenCalledTimes(2);
    expect(rpc.accountViews).toHaveBeenCalledTimes(1);
    expect(await client.manualWarmup(account.id)).toEqual({ succeeded: 1, failed: 1 });
    expect(rpc.accountManualWarmup).toHaveBeenCalledWith(account.id);
    expect(rpc.accountRefreshQuota).toHaveBeenCalledWith(account.id);
    expect(rpc.accountSyncFromIde).toHaveBeenCalledWith('ide');
  }, 15_000);

  it('rejects calls during startup, shutdown, and after admission closes', async () => {
    const socketPath = await endpoint();
    let state: CoreStatus['state'] = 'starting';
    const rpc = operations();
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({ state, pid: 123, gateway: { running: false, port: null } }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();
    const client = new CoreRpcClient(socketPath);

    await expect(client.ping()).rejects.toThrow();
    state = 'running';
    expect(await client.ping()).toBe('pong');
    server.beginShutdown();
    await expect(client.ping()).rejects.toThrow();
    state = 'stopping';
    await expect(client.ping()).rejects.toThrow();
    expect(rpc.accountSummaries).not.toHaveBeenCalled();
  });

  it('does not return internal account errors to RPC clients', async () => {
    const socketPath = await endpoint();
    const rpc = operations();
    rpc.accountSummaries = vi.fn(async () => {
      throw new Error('secret-token-from-storage');
    });
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({ state: 'running', pid: 123, gateway: { running: false, port: null } }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();

    try {
      await new CoreRpcClient(socketPath).accountSummaries();
      expect.fail('Account RPC should reject failed storage reads');
    } catch (error) {
      expect(String(error)).not.toContain('secret-token-from-storage');
    }
  });

  it('does not expose provider details from a failed quota refresh', async () => {
    const socketPath = await endpoint();
    const rpc = operations();
    rpc.accountRefreshQuota = vi.fn(async () => {
      throw new Error('provider failed with private-access-token and proxy-user:proxy-password');
    });
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({ state: 'running', pid: 123, gateway: { running: false, port: null } }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();

    try {
      await new CoreRpcClient(socketPath).refreshAccountQuota(account.id);
      expect.fail('Quota RPC should reject provider failures');
    } catch (error) {
      expect(String(error)).not.toMatch(/private-access-token|proxy-user:proxy-password/);
    }
  });

  it('preserves the owner diagnostic on a reconstructed ORPCError over the private endpoint', async () => {
    const socketPath = await endpoint();
    const rpc = operations();
    let diagnostic: CloudSwitchDiagnostic | undefined;
    rpc.accountSwitch = vi.fn(async (_accountId, _appTarget, diagnosticId) => {
      diagnostic = CloudSwitchDiagnosticSchema.parse({
        schemaVersion: 1,
        diagnosticId,
        operation: 'cloud-account-switch',
        stage: 'process-close',
        reason: 'process-close-failed',
        nativeCode: 'ANTIGRAVITY_PROCESS_FAILED',
        process: { reason: 'window-close-failed', windowsErrorCode: 5 },
        target: 'classic',
        storage: 'credential-store',
        rollback: 'not-attempted',
        reporting: { state: 'not-reported', reason: 'disabled' },
      });
      throw new CloudAccountSwitchError('process-close-failed', diagnostic);
    });
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({ state: 'running', pid: 123, gateway: { running: false, port: null } }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();

    const error = await new CoreRpcClient(socketPath)
      .switchCloudAccount(account.id, 'classic')
      .catch((error: unknown) => error);
    expect(error).toBeInstanceOf(ORPCError);
    if (!(error instanceof ORPCError)) {
      throw new Error('Expected the private client to reconstruct an ORPCError');
    }
    expect(error.data).toEqual({ switchCode: 'process-close-failed', diagnostic });
  });

  it('returns a stable switch error over the private endpoint without owner diagnostics', async () => {
    const socketPath = await endpoint();
    const rpc = operations();
    rpc.accountSwitch = vi.fn(async () => {
      throw new Error('private-access-token proxy-user:proxy-password');
    });
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({ state: 'running', pid: 123, gateway: { running: false, port: null } }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();

    try {
      await new CoreRpcClient(socketPath).switchCloudAccount(account.id, 'agy');
      expect.fail('Switch should reject');
    } catch (error) {
      expect(error).toMatchObject({ data: { switchCode: 'switch-failed' } });
      expect(JSON.stringify(error)).not.toMatch(/private-access-token|proxy-user:proxy-password/);
    }
    expect(rpc.accountSwitch).toHaveBeenCalledExactlyOnceWith(
      account.id,
      'agy',
      expect.stringMatching(/^[a-f0-9-]{36}$/),
    );
  });

  it('allows quota refresh to finish beyond the five-second management timeout', async () => {
    const socketPath = await endpoint();
    const rpc = operations();
    rpc.accountRefreshQuota = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5100));
      return accountView;
    });
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => ({ state: 'running', pid: 123, gateway: { running: false, port: null } }),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc,
    });
    closeables.push(server);
    await server.start();

    expect(await new CoreRpcClient(socketPath).refreshAccountQuota(account.id)).toEqual(
      accountView,
    );
  }, 10_000);

  it('classifies a missing service and rejects oversized local responses', async () => {
    const absent = await endpoint();
    for (const method of ['execute', 'compare']) {
      await expect(
        createLocalRpcFetch(absent)(
          new Request('http://localhost/rpc/playground/' + method, {
            method: 'POST',
            body: 'x'.repeat(PLAYGROUND_RPC_MAX_REQUEST_BYTES + 1),
          }),
        ),
      ).rejects.toThrow('Core RPC request is too large');
    }
    await expect(
      createLocalRpcFetch(absent)(
        new Request('http://localhost/rpc/ping', { method: 'POST', body: 'x'.repeat(5000) }),
      ),
    ).rejects.toBeInstanceOf(CoreRpcTransportError);
    await expect(
      createLocalRpcFetch(absent)(new Request('http://localhost/rpc/ping')),
    ).rejects.toBeInstanceOf(ServiceNotRunningError);
    await expect(new CoreRpcClient(absent).ping()).rejects.toBeInstanceOf(ServiceNotRunningError);

    const oversized = await endpoint();
    const server = http.createServer((_request, response) => {
      response.end('x'.repeat(1024 * 1024 + 1));
    });
    await new Promise<void>((resolve) => server.listen(oversized, resolve));
    closeables.push({ close: () => new Promise<void>((resolve) => server.close(() => resolve())) });
    await expect(
      createLocalRpcFetch(oversized)(new Request('http://localhost/rpc/ping')),
    ).rejects.toBeInstanceOf(CoreRpcTransportError);

    const malformed = await endpoint();
    const malformedServer = http.createServer((_request, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end('{not-json');
    });
    await new Promise<void>((resolve) => malformedServer.listen(malformed, resolve));
    closeables.push({
      close: () => new Promise<void>((resolve) => malformedServer.close(() => resolve())),
    });
    await expect(new CoreRpcClient(malformed).ping()).rejects.toThrow();
  });

  it('cancels and times out stalled RPC requests over the private endpoint', async () => {
    const socketPath = await endpoint();
    let onRequest: (() => void) | undefined;
    const server = http.createServer(() => onRequest?.());
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    closeables.push({ close: () => new Promise<void>((resolve) => server.close(() => resolve())) });

    const controller = new AbortController();
    onRequest = () => controller.abort();
    await expect(
      createLocalRpcFetch(socketPath)(
        new Request('http://localhost/rpc/ping', { signal: controller.signal }),
      ),
    ).rejects.toThrow('cancelled');

    onRequest = undefined;
    await expect(
      createLocalRpcFetch(socketPath, 100)(new Request('http://localhost/rpc/ping')),
    ).rejects.toThrow('timed out');
  });

  it('reflects remote gateway mutations in the management status endpoint', async () => {
    const socketPath = await endpoint();
    let gatewayPort: number | null = null;
    const dependencies: CoreDependencies = {
      enableFileLogging: () => {},
      loadConfig: () => ({
        ...DEFAULT_APP_CONFIG,
        proxy: { ...DEFAULT_APP_CONFIG.proxy, auto_start: false },
      }),
      initializeAccounts: async () => {},
      initializeLocalDatabase: () => {},
      startGateway: async (config) => ({
        success: true,
        port: config.port,
        base_url: `http://localhost:${config.port}`,
      }),
      startGatewayOnPort: async (port) => {
        gatewayPort = port;
        return { success: true, port, base_url: `http://localhost:${port}` };
      },
      stopGateway: async () => {
        gatewayPort = null;
        return true;
      },
      getGatewayStatus: async () => ({
        running: gatewayPort !== null,
        port: gatewayPort ?? 0,
        base_url: gatewayPort === null ? '' : `http://localhost:${gatewayPort}`,
        active_accounts: 0,
      }),
    };
    const core = new CoreService(dependencies);
    await core.start();
    const server = new ManagementServer({
      endpoint: socketPath,
      getStatus: () => core.getStatus(),
      shutdown: async () => {},
      onShutdownError: vi.fn(),
      rpc: createCoreRpcOperations(core),
    });
    closeables.push(server);
    await server.start();
    const rpc = new CoreRpcClient(socketPath);
    const management = new ManagementClient(socketPath);

    expect(await rpc.startGateway(8125)).toEqual({
      success: true,
      port: 8125,
      base_url: 'http://localhost:8125',
    });
    expect((await management.status()).gateway).toEqual({ running: true, port: 8125 });
    expect(await rpc.stopGateway()).toEqual({ success: true });
    expect((await management.status()).gateway).toEqual({ running: false, port: null });
    await core.stop();
  });
});
