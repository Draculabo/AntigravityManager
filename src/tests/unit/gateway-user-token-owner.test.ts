import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createRouterClient } from '@orpc/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManagementServer } from '@/core/management/server';
import { CoreRpcClient } from '@/core/rpc/client';
import { createCoreRpcOperations } from '@/core/rpc/router';
import { router } from '@/ipc/router';
import { ConfigManager } from '@/modules/config/ipc/manager';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { selectIpcAuditRecorder } from '@/modules/proxy-gateway/audit/ipc-audit-recorder';
import { createRemoteIpcAuditRecorder } from '@/modules/proxy-gateway/audit/remote-ipc-audit-recorder';
import { trafficAuditService } from '@/modules/proxy-gateway/audit/traffic-audit.service';
import { selectGatewayUserTokenAdapter } from '@/modules/proxy-gateway/ipc/user-token-adapter';
import type { GatewayUserTokenSettings } from '@/modules/proxy-gateway/user-tokens/gateway-user-token.schema';
import { closeGatewayUserTokenStore } from '@/modules/proxy-gateway/user-tokens/gateway-user-token.store';
import { logger } from '@/shared/logging/logger';
import * as paths from '@/shared/platform/paths';
import { mockCoreGatewayLifecycle } from '../support/core-gateway-lifecycle';

vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});

const renderer = createRouterClient(router).gateway.userTokens;
const settings: GatewayUserTokenSettings = {
  name: 'Fixture client',
  description: 'Development token',
  enabled: true,
  expiresAt: null,
  models: ['gemini-3.7-flash'],
  allowedCidrs: ['127.0.0.1'],
  requestsPerMinute: 12,
  tokenBudget: { kind: 'daily', limit: 1000 },
};
let directory = '';
let server: ManagementServer | undefined;
let primaryKey = '';

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'agm-user-token-owner-'));
  primaryKey = 'fixture-primary-gateway-key';
  vi.spyOn(paths, 'getProxyStateDir').mockReturnValue(directory);
  vi.spyOn(ConfigManager, 'getCachedConfig').mockImplementation(() => ({
    ...DEFAULT_APP_CONFIG,
    proxy: { ...DEFAULT_APP_CONFIG.proxy, api_key: primaryKey },
  }));
  vi.spyOn(logger, 'error').mockImplementation(() => {});
  selectGatewayUserTokenAdapter({ mode: 'desktop-embedded' });
});

afterEach(async () => {
  selectIpcAuditRecorder(undefined);
  selectGatewayUserTokenAdapter({ mode: 'desktop-embedded' });
  await server?.close();
  server = undefined;
  closeGatewayUserTokenStore();
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

async function selectCore(): Promise<CoreRpcClient> {
  const endpoint =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\${basename(directory)}`
      : join(directory, 'core.sock');
  server = new ManagementServer({
    endpoint,
    getStatus: () => ({
      state: 'running',
      pid: process.pid,
      gateway: { running: false, port: null },
    }),
    shutdown: async () => {},
    onShutdownError: vi.fn(),
    rpc: createCoreRpcOperations(mockCoreGatewayLifecycle()),
  });
  await server.start();
  const client = new CoreRpcClient(endpoint);
  selectGatewayUserTokenAdapter({ mode: 'standalone-core', client });
  selectIpcAuditRecorder(createRemoteIpcAuditRecorder(client));
  return client;
}

describe('gateway user token management', () => {
  it('requires a primary key and preserves a fixed, sanitized renderer error across selected owners', async () => {
    primaryKey = '';
    await expect(renderer.create(settings)).rejects.toMatchObject({
      data: { gatewayUserTokenCode: 'gateway-key-required' },
    });
    await selectCore();
    await expect(renderer.create(settings)).rejects.toMatchObject({
      data: { gatewayUserTokenCode: 'gateway-key-required' },
    });
    expect(await renderer.list({ offset: 0 })).toEqual({ rows: [], total: 0 });
  });

  it('keeps issuance and rotation as the only secret-bearing replies across desktop and private Core RPC', async () => {
    const audit = vi.spyOn(trafficAuditService, 'startParent');
    const first = await renderer.create(settings);
    expect(first.token).toMatchObject({ ...settings, suffix: first.secret.slice(-4) });
    const client = await selectCore();
    expect(await renderer.list({ offset: 0 })).toEqual({ rows: [first.token], total: 1 });

    const edited = await renderer.update({
      id: first.token.id,
      settings: { ...settings, enabled: false },
    });
    expect(edited).toMatchObject({ id: first.token.id, enabled: false });
    const rotated = await renderer.rotate({ id: first.token.id });
    expect(rotated.secret).not.toBe(first.secret);
    expect(rotated.token).toMatchObject({
      id: first.token.id,
      suffix: rotated.secret.slice(-4),
      enabled: false,
      usage: first.token.usage,
    });
    const list = await client.userTokens.list({ offset: 0 });
    expect(list).toEqual({ rows: [rotated.token], total: 1 });
    expect(JSON.stringify(list)).not.toContain(first.secret);
    expect(JSON.stringify(list)).not.toContain(rotated.secret);
    expect(audit).not.toHaveBeenCalled();
  });

  it('filters by the current credential across selected owners and returns only option metadata', async () => {
    const audit = vi.spyOn(trafficAuditService, 'startParent');
    const first = await renderer.create(settings);
    const option = { id: first.token.id, name: settings.name, suffix: first.token.suffix };
    const firstDigest = createHash('sha256').update(first.secret).digest('hex');

    expect(await renderer.filterOptions({ kind: 'list' })).toEqual([option]);
    expect(await renderer.filterOptions({ kind: 'digest', digest: firstDigest })).toEqual([option]);

    await selectCore();
    const renamed = { ...option, name: 'Renamed fixture' };
    await renderer.update({ id: option.id, settings: { ...settings, name: renamed.name } });
    expect(await renderer.filterOptions({ kind: 'list' })).toEqual([renamed]);
    expect(await renderer.filterOptions({ kind: 'digest', digest: firstDigest })).toEqual([
      renamed,
    ]);

    const rotated = await renderer.rotate({ id: option.id });
    const rotatedDigest = createHash('sha256').update(rotated.secret).digest('hex');
    expect(await renderer.filterOptions({ kind: 'digest', digest: firstDigest })).toEqual([]);
    expect(await renderer.filterOptions({ kind: 'digest', digest: rotatedDigest })).toEqual([
      { ...renamed, suffix: rotated.token.suffix },
    ]);
    expect(audit).not.toHaveBeenCalled();
  });

  it('keeps the renderer settings limits within the ordinary private RPC request envelope', async () => {
    await selectCore();
    const boundedSettings: GatewayUserTokenSettings = {
      ...settings,
      name: '网'.repeat(80),
      description: '关'.repeat(200),
      models: Array.from({ length: 16 }, (_, index) => `model-${index}`.padEnd(100, 'x')),
      allowedCidrs: Array.from(
        { length: 12 },
        (_, index) => `ffff:ffff:ffff:ffff:ffff:ffff:ffff:fff${index.toString(16)}/128`,
      ),
    };
    const issued = await renderer.create(boundedSettings);
    const edited = await renderer.update({ id: issued.token.id, settings: boundedSettings });
    expect(edited).toMatchObject(boundedSettings);
  });
});
