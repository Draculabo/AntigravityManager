import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouterClient } from '@orpc/server';
import { accounts } from '@/shared/persistence/database/schema';
import { getCloudDb } from '@/modules/cloud-account/persistence/cloud-account-db';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { listCloudAccountOrganization } from '@/modules/cloud-account/persistence/cloud-account-organization';
import { cloudRouter } from '@/modules/cloud-account/ipc/router';
import { selectCloudAccountAdapter } from '@/modules/cloud-account/ipc/cloud-account-adapter';
import { CoreRpcClient } from '@/core/rpc/client';
import { ManagementServer } from '@/core/management/server';
import { createCoreRpcOperations } from '@/core/rpc/router';
import { mockCoreGatewayLifecycle } from '../support/core-gateway-lifecycle';

const state = vi.hoisted(() => ({ directory: '' }));
vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});
vi.mock('@/shared/platform/paths', async (original) => ({
  ...(await original<typeof import('@/shared/platform/paths')>()),
  getCloudAccountsDbPath: () => path.join(state.directory, 'accounts.db'),
}));
vi.mock('@/modules/cloud-account/ipc/handler', () => ({}));

let server: ManagementServer | undefined;
beforeEach(async () => {
  state.directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agm-organization-'));
  const { raw, orm } = getCloudDb();
  try {
    orm
      .insert(accounts)
      .values(
        ['one', 'two'].map((id) => ({
          id,
          provider: 'google',
          email: `${id}@example.test`,
          tokenJson: '{}',
          createdAt: 1,
          lastUsed: 1,
        })),
      )
      .run();
  } finally {
    raw.close();
  }
});
afterEach(async () => {
  selectCloudAccountAdapter({ mode: 'desktop-embedded' });
  await server?.close();
  server = undefined;
  await fs.rm(state.directory, { recursive: true, force: true });
});

describe.each(['desktop-embedded', 'standalone-core'] as const)('%s organization', (mode) => {
  it('persists organization without partial updates, preserves tags and removes deleted metadata', async () => {
    if (mode === 'standalone-core') {
      const endpoint =
        process.platform === 'win32'
          ? `\\\\.\\pipe\\agm-organization-${path.basename(state.directory)}`
          : path.join(state.directory, 'core.sock');
      server = new ManagementServer({
        endpoint,
        getStatus: () => ({ state: 'running', pid: 123, gateway: { running: false, port: null } }),
        shutdown: async () => {},
        onShutdownError: vi.fn(),
        rpc: createCoreRpcOperations(mockCoreGatewayLifecycle()),
      });
      await server.start();
      selectCloudAccountAdapter({ mode, client: new CoreRpcClient(endpoint) });
    }
    const client = createRouterClient(cloudRouter);
    expect([...listCloudAccountOrganization()]).toEqual([]);
    await client.updateOrganization({ accountIds: ['one'], tags: [' Primary '] });
    await client.updateOrganization({ accountIds: ['one', 'two'], group: 'Work' });
    const expected = [
      ['one', { group: 'Work', tags: ['Primary'] }],
      ['two', { group: 'Work', tags: [] }],
    ];
    expect([...listCloudAccountOrganization()]).toEqual(expected);
    await client.updateOrganization({ accountIds: ['one'], alias: '  Demo  ' });
    expect(listCloudAccountOrganization().get('one')).toEqual({
      alias: 'Demo',
      group: 'Work',
      tags: ['Primary'],
    });
    await expect(
      client.updateOrganization({ accountIds: ['one', 'two'], alias: 'Batch' }),
    ).rejects.toThrow();
    await client.updateOrganization({ accountIds: ['one'], alias: null });
    expect([...listCloudAccountOrganization()]).toEqual(expected);
    await expect(
      client.updateOrganization({ accountIds: ['one', 'missing'], group: null }),
    ).rejects.toThrow();
    await expect(
      client.updateOrganization({ accountIds: ['one'], tags: ['tag', 'TAG'] }),
    ).rejects.toThrow();
    expect([...listCloudAccountOrganization()]).toEqual(expected);
    await client.updateOrganization({ accountIds: ['one'], alias: 'Local', tags: [], group: null });
    expect(listCloudAccountOrganization().get('one')).toEqual({
      alias: 'Local',
      group: null,
      tags: [],
    });
    await CloudAccountRepo.removeAccount('one');
    expect([...listCloudAccountOrganization()]).toEqual(expected.slice(1));
    await client.updateOrganization({ accountIds: ['two'], group: null });
    expect([...listCloudAccountOrganization()]).toEqual([]);
  });
});
