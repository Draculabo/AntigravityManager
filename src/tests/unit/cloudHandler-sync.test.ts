import fs from 'fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ProtobufUtils } from '../../shared/serialization/protobuf';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import {
  AGY_SYNC_FROM_IDE_UNSUPPORTED_MESSAGE,
  IdeAccountImportAdapter,
} from '@/modules/cloud-account/persistence/ide-account-import-adapter';
import { readClientAccountToken, resolveClientAccountStorage } from '@/modules/antigravity-runtime';
import {
  OAuthTokenRefreshError,
  type UserInfo,
} from '@/modules/cloud-account/services/GoogleAPIService';
import {
  CLOUD_ACCOUNT_REAUTH_REQUIRED_REASON,
  CloudAccountRefreshBlockedError,
  CloudAccountRefreshService,
} from '@/modules/cloud-account/services/CloudAccountRefreshService';
import { formatSwitchRefreshError } from '@/modules/cloud-account/services/cloud-account-switch.service';
import { refreshAccountQuotaForDesktop } from '@/modules/cloud-account/ipc/quota-refresh-desktop';
import { toSyncLocalAccountORPCError } from '@/modules/cloud-account/services/ide-account-sync-error';
vi.mock('@/modules/app-shell/ipc/tray/handler', () => ({ refreshTrayAccount: vi.fn() }));
vi.mock('@/modules/cloud-account/local-import/local-account-post-import.service', () => ({
  localAccountPostImportService: { schedule: vi.fn() },
}));
vi.mock('@/modules/identity-profile/ipc/handler', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/identity-profile/ipc/handler')>();
  return {
    ...actual,
    ensureIdentityProfileStorage: vi.fn(),
    ensureGlobalOriginalFromCurrentStorage: vi.fn(),
  };
});
let mockData: Record<string, string>;
let mockDataByDbPath: Record<string, Record<string, string>>;
let activeMockDbPath = 'mock-db';
let busyOnFirstGet = false;
let getCallCount = 0;
let runCalls: Array<{ sql: string; args: unknown[] }>;
let getAntigravityDbPathsCalls: unknown[];
let mockAntigravityDbPaths = ['mock-db'];
interface MockOrm {
  select: () => {
    from: () => {
      where: (condition: { __key?: string }) => {
        orderBy: () => { all: () => Array<{ value: string }> };
        all: () => Array<{ value: string }>;
      };
    };
  };
  insert: () => {
    values: (values: { key: string; value: string }) => {
      onConflictDoUpdate: () => { run: () => { changes: number } };
    };
  };
  update: () => {
    set: (values: { value?: string }) => {
      where: (condition: { __key?: string }) => { run: () => { changes: number } };
    };
  };
  delete: () => {
    where: (condition: { __key?: string }) => { run: () => { changes: number } };
  };
  transaction: (fn: (tx: MockOrm) => void) => void;
}

let mockOrm: MockOrm;

function createMockUserInfo(email: string, name: string): UserInfo {
  return {
    id: `id-${email}`,
    email,
    verified_email: true,
    name,
    given_name: name,
    family_name: 'User',
    picture: '',
  };
}

vi.mock('drizzle-orm', () => ({
  eq: (_column: unknown, value: string) => ({ __key: value }),
  like: (_column: unknown, value: string) => ({ __like: value }),
  or: (...conditions: unknown[]) => ({ __or: conditions }),
  desc: (value: unknown) => value,
}));

vi.mock('@/shared/persistence/database/dbConnection', () => ({
  openDrizzleConnection: (dbPath: string) => {
    activeMockDbPath = dbPath;
    return {
      raw: { close: vi.fn() },
      orm: mockOrm,
    };
  },
}));

vi.mock('../../shared/platform/paths', () => ({
  getAgentDir: () => 'mock-agent-dir',
  getAntigravityDbPaths: (target?: unknown) => {
    getAntigravityDbPathsCalls.push(target);
    return mockAntigravityDbPaths;
  },
  getCloudAccountsDbPath: () => 'mock-cloud-db',
  refreshAntigravityProcessCache: () => Promise.resolve(),
}));

vi.mock('../../shared/logging/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('@/modules/cloud-account/services/GoogleAPIService', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/modules/cloud-account/services/GoogleAPIService')>();
  return {
    ...original,
    GoogleAPIService: {
      ...original.GoogleAPIService,
      getUserInfo: vi.fn(),
      refreshAccessToken: vi.fn(),
    },
  };
});

vi.mock('@/modules/antigravity-runtime/credentials/antigravityCredentialStore', () => ({
  readAgyAccountToken: vi.fn(async () => null),
  readAntigravityCredentialStoreToken: vi.fn(() => null),
  writeAntigravityCredentialStoreToken: vi.fn(),
}));

vi.mock('@/modules/antigravity-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/antigravity-runtime')>();
  return {
    ...actual,
    readClientAccountToken: vi.fn(async () => null),
    resolveClientAccountStorage: vi.fn(async () => 'sqlite'),
    prepareClientAccountWrite: async (
      ...args: Parameters<typeof actual.prepareClientAccountWrite>
    ) => {
      const clientAccountWrite =
        await import('@/modules/antigravity-runtime/credentials/clientAccountWrite');
      return clientAccountWrite.prepareClientAccountWrite(...args);
    },
  };
});

describe('IdeAccountImportAdapter.syncFromIde', () => {
  it('does not persist imported credentials if identity storage preparation fails', async () => {
    const { ensureIdentityProfileStorage } = await import('@/modules/identity-profile/ipc/handler');
    vi.mocked(ensureIdentityProfileStorage).mockImplementationOnce(() => {
      throw new Error('invalid identity storage');
    });
    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    const persist = vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();
    const { importCloudAccounts } =
      await import('@/modules/cloud-account/services/cloud-account-file-policy.service');
    await expect(
      importCloudAccounts(
        JSON.stringify({
          version: '1.0',
          exportedAt: 1,
          accounts: [
            {
              provider: 'google',
              email: 'import@example.com',
              token: {
                access_token: 'fixture-access',
                refresh_token: 'fixture-refresh',
                expires_in: 3600,
                expiry_timestamp: 4102444800,
                token_type: 'Bearer',
              },
            },
          ],
        }),
      ),
    ).rejects.toThrow('invalid identity storage');
    expect(persist).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveClientAccountStorage).mockResolvedValue('sqlite');
    vi.mocked(readClientAccountToken).mockResolvedValue(null);
    mockData = {};
    mockDataByDbPath = {};
    activeMockDbPath = 'mock-db';
    mockAntigravityDbPaths = ['mock-db'];
    busyOnFirstGet = false;
    getCallCount = 0;
    runCalls = [];
    getAntigravityDbPathsCalls = [];
    vi.spyOn(fs, 'existsSync').mockReturnValue(true);
    mockOrm = {
      select: () => ({
        from: () => ({
          where: (condition: { __key?: string }) => {
            const all = () => {
              getCallCount += 1;
              if (busyOnFirstGet && getCallCount === 1) {
                const error = new Error('SQLITE_BUSY');
                (error as { code?: string }).code = 'SQLITE_BUSY';
                throw error;
              }
              const key = condition?.__key ?? '';
              const value = mockDataByDbPath[activeMockDbPath]?.[key] ?? mockData[key];
              if (value === undefined) {
                return [];
              }
              return [{ value }];
            };
            return { all, orderBy: () => ({ all }) };
          },
        }),
      }),
      insert: () => ({
        values: (values: { key: string; value: string }) => ({
          onConflictDoUpdate: () => ({
            run: () => {
              runCalls.push({ sql: 'insert', args: [values] });
              return { changes: 1 };
            },
          }),
        }),
      }),
      update: () => ({
        set: (values: { value?: string }) => ({
          where: (condition: { __key?: string }) => ({
            run: () => {
              runCalls.push({ sql: 'update', args: [values, condition] });
              return { changes: 1 };
            },
          }),
        }),
      }),
      delete: () => ({
        where: (condition: { __key?: string }) => ({
          run: () => {
            runCalls.push({ sql: 'delete', args: [condition] });
            return { changes: 1 };
          },
        }),
      }),
      transaction: (fn: (tx: typeof mockOrm) => void) => {
        fn(mockOrm);
      },
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should resolve IDE database paths from the selected app target', async () => {
    const accessToken = 'access-ide-target';
    const refreshToken = 'refresh-ide-target';
    const oldB64 = Buffer.from(
      ProtobufUtils.createOAuthTokenInfo(accessToken, refreshToken, 1700000000),
    ).toString('base64');

    mockData['jetskiStateSync.agentManagerInitState'] = oldB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('ide-target@example.com', 'IDE Target User'),
    );

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    await IdeAccountImportAdapter.syncFromIde('ide');

    expect(getAntigravityDbPathsCalls).toEqual(['ide']);
  });

  it('syncs the current Windows IDE account from the credential store', async () => {
    vi.mocked(resolveClientAccountStorage).mockResolvedValue('credential-store');
    vi.mocked(readClientAccountToken).mockResolvedValue({
      accessToken: 'keyring-access',
      refreshToken: 'keyring-refresh',
      expiryTimestamp: 1700000000,
      idToken: 'keyring-id-token',
      projectId: 'keyring-project',
    });
    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('keyring@example.com', 'Keyring User'),
    );
    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde('ide');

    expect(readClientAccountToken).toHaveBeenCalledExactlyOnceWith('ide');
    expect(getAntigravityDbPathsCalls).toEqual([]);
    expect(GoogleAPIService.getUserInfo).toHaveBeenCalledExactlyOnceWith('keyring-access');
    expect(account?.email).toBe('keyring@example.com');
    expect(account?.token.project_id).toBe('keyring-project');
  });

  it('should reject agy CLI sync before reading IDE SQLite paths', async () => {
    await expect(IdeAccountImportAdapter.syncFromIde('agy')).rejects.toThrow(
      AGY_SYNC_FROM_IDE_UNSUPPORTED_MESSAGE,
    );

    expect(getAntigravityDbPathsCalls).toEqual([]);
  });

  it('should prefer unified oauth token when present', async () => {
    const accessToken = 'access-new';
    const refreshToken = 'refresh-new';
    const unifiedB64 = ProtobufUtils.createUnifiedOAuthToken(
      accessToken,
      refreshToken,
      1700001800,
      true,
      'id-new',
    );

    const oldB64 = Buffer.from(
      ProtobufUtils.createOAuthTokenInfo('access-old', 'refresh-old', 1700000000),
    ).toString('base64');

    mockData['antigravityUnifiedStateSync.oauthToken'] = unifiedB64;
    mockData['jetskiStateSync.agentManagerInitState'] = oldB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('new@example.com', 'New User'),
    );

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

    const account = await IdeAccountImportAdapter.syncFromIde();

    expect(GoogleAPIService.getUserInfo).toHaveBeenCalledWith(accessToken);
    expect(account?.email).toBe('new@example.com');
    expect(account?.token.id_token).toBe('id-new');
    expect(account?.token.expires_in).toBe(1800);
    expect(account?.token.expiry_timestamp).toBe(1_700_001_800);
    expect(account?.token.is_gcp_tos).toBe(false);
  });

  it('reads enterprise project preference from IDE unified state when syncing new account', async () => {
    const accessToken = 'access-enterprise';
    const refreshToken = 'refresh-enterprise';
    const unifiedB64 = ProtobufUtils.createUnifiedOAuthToken(accessToken, refreshToken, 1700000000);
    const projectPayload = ProtobufUtils.createStringValuePayload('enterprise-project-1');
    const enterprisePreferenceB64 = ProtobufUtils.createUnifiedStateEntry(
      'enterpriseGcpProjectId',
      projectPayload,
    );

    mockData['antigravityUnifiedStateSync.oauthToken'] = unifiedB64;
    mockData['antigravityUnifiedStateSync.enterprisePreferences'] = enterprisePreferenceB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('enterprise@example.com', 'Enterprise User'),
    );

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde();

    expect(GoogleAPIService.getUserInfo).toHaveBeenCalledWith(accessToken);
    expect(account?.email).toBe('enterprise@example.com');
    expect(account?.token.project_id).toBe('enterprise-project-1');
  });

  it('should fall back to old oauth token when unified is missing', async () => {
    const accessToken = 'access-old';
    const refreshToken = 'refresh-old';
    const oldB64 = Buffer.from(
      ProtobufUtils.createOAuthTokenInfo(accessToken, refreshToken, 1700000000),
    ).toString('base64');

    mockData['jetskiStateSync.agentManagerInitState'] = oldB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('old@example.com', 'Old User'),
    );

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde();

    expect(GoogleAPIService.getUserInfo).toHaveBeenCalledWith(accessToken);
    expect(account?.email).toBe('old@example.com');
  });

  it('preserves existing token metadata and proxy settings when syncing existing account', async () => {
    const accessToken = 'access-updated';
    const refreshToken = 'refresh-updated';
    const oldB64 = Buffer.from(
      ProtobufUtils.createOAuthTokenInfo(accessToken, refreshToken, 1700000000),
    ).toString('base64');

    mockData['jetskiStateSync.agentManagerInitState'] = oldB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('existing@example.com', 'Existing User'),
    );

    const existingAccount = {
      id: 'existing-id',
      provider: 'google' as const,
      email: 'existing@example.com',
      name: 'Existing User',
      avatar_url: 'https://example.com/avatar.png',
      token: {
        access_token: 'old-access',
        refresh_token: 'old-refresh',
        expires_in: 3600,
        expiry_timestamp: 1699999999,
        token_type: 'Bearer',
        email: 'existing@example.com',
        project_id: 'project-keep',
        oauth_client_key: 'custom-client',
        session_id: 'session-keep',
        upstream_proxy_url: 'http://127.0.0.1:8080',
      },
      quota: undefined,
      device_profile: undefined,
      device_history: undefined,
      created_at: 1690000000,
      last_used: 1690000100,
      status: 'active' as const,
      is_active: false,
      proxy_url: 'http://127.0.0.1:7890',
    };

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([existingAccount]);
    const addAccountSpy = vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde();

    expect(account?.id).toBe('existing-id');
    expect(account?.token.project_id).toBe('project-keep');
    expect(account?.token.oauth_client_key).toBe('custom-client');
    expect(account?.token.session_id).toBe('session-keep');
    expect(account?.token.upstream_proxy_url).toBe('http://127.0.0.1:8080');
    expect(account?.proxy_url).toBe('http://127.0.0.1:7890');

    expect(addAccountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'existing-id',
        token: expect.objectContaining({
          access_token: accessToken,
          refresh_token: refreshToken,
          project_id: 'project-keep',
          oauth_client_key: 'custom-client',
        }),
        proxy_url: 'http://127.0.0.1:7890',
      }),
      expect.any(Array),
    );
  });

  it('should recover project_id from IDE enterprise preferences when existing project_id is blank', async () => {
    const accessToken = 'access-blank-project';
    const refreshToken = 'refresh-blank-project';
    const unifiedB64 = ProtobufUtils.createUnifiedOAuthToken(
      accessToken,
      refreshToken,
      1700000000,
      true,
    );
    const enterprisePreferenceB64 = ProtobufUtils.createUnifiedStateEntry(
      'enterpriseGcpProjectId',
      ProtobufUtils.createStringValuePayload('enterprise-project-recovered'),
    );

    mockData['antigravityUnifiedStateSync.oauthToken'] = unifiedB64;
    mockData['antigravityUnifiedStateSync.enterprisePreferences'] = enterprisePreferenceB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('existing@example.com', 'Existing User'),
    );

    const existingAccount = {
      id: 'existing-id',
      provider: 'google' as const,
      email: 'existing@example.com',
      name: 'Existing User',
      avatar_url: 'https://example.com/avatar.png',
      token: {
        access_token: 'old-access',
        refresh_token: 'old-refresh',
        expires_in: 3600,
        expiry_timestamp: 1699999999,
        token_type: 'Bearer',
        email: 'existing@example.com',
        project_id: '   ',
        oauth_client_key: 'custom-client',
      },
      quota: undefined,
      device_profile: undefined,
      device_history: undefined,
      created_at: 1690000000,
      last_used: 1690000100,
      status: 'active' as const,
      is_active: false,
      proxy_url: 'http://127.0.0.1:7890',
    };

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([existingAccount]);
    const addAccountSpy = vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde();

    expect(account?.token.project_id).toBe('enterprise-project-recovered');
    expect(addAccountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        token: expect.objectContaining({
          project_id: 'enterprise-project-recovered',
        }),
      }),
      expect.any(Array),
    );
  });

  it('should reset stale blocked status after successful IDE resync', async () => {
    const accessToken = 'access-status-reset';
    const refreshToken = 'refresh-status-reset';
    const oldB64 = Buffer.from(
      ProtobufUtils.createOAuthTokenInfo(accessToken, refreshToken, 1700000000),
    ).toString('base64');

    mockData['jetskiStateSync.agentManagerInitState'] = oldB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('existing@example.com', 'Existing User'),
    );

    const existingAccount = {
      id: 'existing-id',
      provider: 'google' as const,
      email: 'existing@example.com',
      name: 'Existing User',
      avatar_url: 'https://example.com/avatar.png',
      token: {
        access_token: 'old-access',
        refresh_token: 'old-refresh',
        expires_in: 3600,
        expiry_timestamp: 1699999999,
        token_type: 'Bearer',
        email: 'existing@example.com',
      },
      quota: undefined,
      device_profile: undefined,
      device_history: undefined,
      created_at: 1690000000,
      last_used: 1690000100,
      status: 'rate_limited' as const,
      status_reason: 'RESOURCE_EXHAUSTED',
      is_active: false,
      proxy_url: 'http://127.0.0.1:7890',
    };

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([existingAccount]);
    const addAccountSpy = vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde();

    expect(account?.status).toBe('active');
    expect(account?.status_reason).toBeUndefined();
    expect(addAccountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'active',
        status_reason: undefined,
      }),
      expect.any(Array),
    );
  });

  it('should retry when sqlite is busy', async () => {
    busyOnFirstGet = true;
    const accessToken = 'access-retry';
    const refreshToken = 'refresh-retry';
    const oldB64 = Buffer.from(
      ProtobufUtils.createOAuthTokenInfo(accessToken, refreshToken, 1700000000),
    ).toString('base64');

    mockData['jetskiStateSync.agentManagerInitState'] = oldB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('retry@example.com', 'Retry User'),
    );

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde();

    expect(GoogleAPIService.getUserInfo).toHaveBeenCalledWith(accessToken);
    expect(account?.email).toBe('retry@example.com');
  });

  it('should continue to the next IDE database when an earlier existing path has no cloud token', async () => {
    mockAntigravityDbPaths = ['empty-db', 'token-db'];
    const accessToken = 'access-second-db';
    const refreshToken = 'refresh-second-db';
    mockDataByDbPath = {
      'token-db': {
        jetskiStateSync: 'unused',
        jetskiStateSync_agentManagerInitState: 'unused',
        jetskiStateSyncAgentManagerInitState: 'unused',
        'jetskiStateSync.agentManagerInitState': Buffer.from(
          ProtobufUtils.createOAuthTokenInfo(accessToken, refreshToken, 1700000000),
        ).toString('base64'),
      },
    };

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo).mockResolvedValue(
      createMockUserInfo('second-db@example.com', 'Second Db User'),
    );

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde('ide');

    expect(account?.email).toBe('second-db@example.com');
    expect(GoogleAPIService.getUserInfo).toHaveBeenCalledWith(accessToken);
  });

  it('should refresh the IDE token when user info rejects the stored access token', async () => {
    const staleAccessToken = 'stale-access';
    const refreshToken = 'refresh-for-resync';
    const refreshedAccessToken = 'fresh-access';
    const oldB64 = Buffer.from(
      ProtobufUtils.createOAuthTokenInfo(staleAccessToken, refreshToken, 1700000000),
    ).toString('base64');

    mockData['jetskiStateSync.agentManagerInitState'] = oldB64;

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.mocked(GoogleAPIService.getUserInfo)
      .mockRejectedValueOnce(
        new Error('Failed to fetch user info: {"error":{"code":401,"status":"UNAUTHENTICATED"}}'),
      )
      .mockResolvedValueOnce(createMockUserInfo('refreshed@example.com', 'Refreshed User'));
    vi.mocked(GoogleAPIService.refreshAccessToken).mockResolvedValue({
      access_token: refreshedAccessToken,
      refresh_token: 'rotated-refresh',
      expires_in: 3600,
      token_type: 'Bearer',
      id_token: 'refreshed-id-token',
    });

    vi.spyOn(CloudAccountRepo, 'getAccounts').mockResolvedValue([]);
    const addAccountSpy = vi.spyOn(CloudAccountRepo, 'addAccount').mockResolvedValue();

    const account = await IdeAccountImportAdapter.syncFromIde('ide');

    expect(GoogleAPIService.refreshAccessToken).toHaveBeenCalledWith(refreshToken);
    expect(GoogleAPIService.getUserInfo).toHaveBeenNthCalledWith(1, staleAccessToken);
    expect(GoogleAPIService.getUserInfo).toHaveBeenNthCalledWith(2, refreshedAccessToken);
    expect(account?.email).toBe('refreshed@example.com');
    expect(account?.token.access_token).toBe(refreshedAccessToken);
    expect(account?.token.refresh_token).toBe('rotated-refresh');
    expect(account?.token.id_token).toBe('refreshed-id-token');
    expect(addAccountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        token: expect.objectContaining({
          access_token: refreshedAccessToken,
          refresh_token: 'rotated-refresh',
          id_token: 'refreshed-id-token',
        }),
      }),
      expect.any(Array),
    );
  });

  it('exports account metadata without tokens when stripping sensitive data', async () => {
    vi.resetModules();
    const account = {
      id: 'id',
      provider: 'google' as const,
      email: 'test@example.com',
      name: 'Test',
      avatar_url: '',
      token: {
        access_token: 'access',
        refresh_token: 'refresh',
        expires_in: 3600,
        expiry_timestamp: 1700000000,
        token_type: 'Bearer',
        email: 'test@example.com',
      },
      created_at: 1700000000,
      last_used: 1700000000,
      status: 'active' as const,
      is_active: true,
    };
    const { CloudAccountRepo: RepoWithMock } =
      await import('@/modules/cloud-account/persistence/cloudHandler');
    vi.spyOn(RepoWithMock, 'getAccounts').mockResolvedValue([account]);

    const { exportCloudAccounts } =
      await import('@/modules/cloud-account/services/cloud-account-file-policy.service');

    const exported = JSON.parse(await exportCloudAccounts(true)) as {
      accounts: Array<{ token?: unknown; email: string }>;
    };

    expect(exported.accounts).toHaveLength(1);
    expect(exported.accounts[0]?.email).toBe('test@example.com');
    expect(exported.accounts[0]).not.toHaveProperty('token');
  });

  it('preserves existing tokens and skips new accounts when importing stripped exports', async () => {
    vi.resetModules();
    const existingAccount = {
      id: 'existing-id',
      provider: 'google' as const,
      email: 'existing@example.com',
      name: 'Existing',
      avatar_url: '',
      token: {
        access_token: 'existing-access',
        refresh_token: 'existing-refresh',
        expires_in: 3600,
        expiry_timestamp: 1700000000,
        token_type: 'Bearer',
        email: 'existing@example.com',
      },
      health: {
        oauth: {
          refresh_blocked: true,
          invalid_grant_count: 2,
          reason: 'invalid_grant' as const,
        },
      },
      created_at: 1700000000,
      last_used: 1700000000,
      status: 'active' as const,
      is_active: true,
    };
    const { CloudAccountRepo: RepoWithMock } =
      await import('@/modules/cloud-account/persistence/cloudHandler');
    vi.spyOn(RepoWithMock, 'getAccounts').mockResolvedValue([existingAccount]);
    const addAccountSpy = vi.spyOn(RepoWithMock, 'addAccount').mockResolvedValue();

    const { importCloudAccounts } =
      await import('@/modules/cloud-account/services/cloud-account-file-policy.service');

    const result = await importCloudAccounts(
      JSON.stringify({
        version: '1.0',
        exportedAt: 1700000000,
        accounts: [
          {
            provider: 'google',
            email: 'existing@example.com',
            name: 'Renamed',
          },
          {
            provider: 'google',
            email: 'new@example.com',
            name: 'New',
          },
        ],
      }),
    );

    expect(result.updated).toBe(1);
    expect(result.imported).toBe(0);
    expect(result.errors).toEqual([{ email: 'new@example.com', code: 'tokens-missing' }]);
    expect(addAccountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'existing@example.com',
        name: 'Renamed',
        token: existingAccount.token,
        health: existingAccount.health,
        last_used: existingAccount.last_used,
      }),
      expect.any(Array),
    );
  });

  it('clears only OAuth health when imported credentials replace a blocked account token', async () => {
    vi.resetModules();
    const validation = {
      status: 'requires_action' as const,
      reason: 'VALIDATION_REQUIRED' as const,
      detected_at_ms: 1,
      next_probe_at_ms: 2,
    };
    const existingAccount = {
      id: 'existing-id',
      provider: 'google' as const,
      email: 'existing@example.com',
      token: {
        access_token: 'old-access',
        refresh_token: 'old-refresh',
        expires_in: 3600,
        expiry_timestamp: 1700000000,
        token_type: 'Bearer',
      },
      health: {
        validation,
        oauth: {
          refresh_blocked: true,
          invalid_grant_count: 2,
          reason: 'invalid_grant' as const,
        },
      },
      created_at: 1700000000,
      last_used: 1700000000,
      status: 'expired' as const,
      status_reason: 'Repeated OAuth invalid_grant responses require account reauthorization',
      is_active: false,
    };
    const { CloudAccountRepo: RepoWithMock } =
      await import('@/modules/cloud-account/persistence/cloudHandler');
    vi.spyOn(RepoWithMock, 'getAccounts').mockResolvedValue([existingAccount]);
    const addAccountSpy = vi.spyOn(RepoWithMock, 'addAccount').mockResolvedValue();
    const { CloudAccountRefreshService: RefreshServiceWithMock } =
      await import('@/modules/cloud-account/services/CloudAccountRefreshService');
    const clearFailureStateSpy = vi
      .spyOn(RefreshServiceWithMock, 'clearFailureState')
      .mockResolvedValue();
    const { importCloudAccounts } =
      await import('@/modules/cloud-account/services/cloud-account-file-policy.service');

    const result = await importCloudAccounts(
      JSON.stringify({
        version: '1.0',
        exportedAt: 1700000000,
        accounts: [
          {
            provider: 'google',
            email: 'existing@example.com',
            token: {
              access_token: 'replacement-access',
              refresh_token: 'replacement-refresh',
              expires_in: 3600,
              expiry_timestamp: 1800000000,
              token_type: 'Bearer',
            },
          },
        ],
      }),
    );

    expect(result).toMatchObject({ updated: 1, errors: [] });
    expect(addAccountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        token: expect.objectContaining({ access_token: 'replacement-access' }),
        health: { validation },
        status: 'active',
        status_reason: undefined,
      }),
      expect.any(Array),
    );
    expect(clearFailureStateSpy).toHaveBeenCalledWith('existing-id', expect.any(Function));
  });

  it('keeps a durable OAuth block when an unchanged exported refresh grant is reimported', async () => {
    vi.resetModules();
    const existingAccount = {
      id: 'blocked-id',
      provider: 'google' as const,
      email: 'blocked@example.com',
      token: {
        access_token: 'blocked-access',
        refresh_token: 'revoked-refresh-grant',
        expires_in: 3600,
        expiry_timestamp: 1700000000,
        token_type: 'Bearer',
      },
      health: {
        oauth: {
          refresh_blocked: true,
          invalid_grant_count: 2,
          reason: 'invalid_grant' as const,
        },
      },
      created_at: 1700000000,
      last_used: 1700000000,
      status: 'expired' as const,
      status_reason: 'Repeated OAuth invalid_grant responses require account reauthorization',
      is_active: false,
    };
    const { CloudAccountRepo: RepoWithMock } =
      await import('@/modules/cloud-account/persistence/cloudHandler');
    vi.spyOn(RepoWithMock, 'getAccounts').mockResolvedValue([existingAccount]);
    const addAccountSpy = vi.spyOn(RepoWithMock, 'addAccount').mockResolvedValue();
    const { CloudAccountRefreshService: RefreshServiceWithMock } =
      await import('@/modules/cloud-account/services/CloudAccountRefreshService');
    const clearFailureStateSpy = vi
      .spyOn(RefreshServiceWithMock, 'clearFailureState')
      .mockResolvedValue();
    const { exportCloudAccounts, importCloudAccounts } =
      await import('@/modules/cloud-account/services/cloud-account-file-policy.service');

    const exported = await exportCloudAccounts(false);
    expect(JSON.parse(exported).accounts[0]).not.toHaveProperty('health');

    const result = await importCloudAccounts(exported, 'overwrite');

    expect(result).toMatchObject({ updated: 1, errors: [] });
    expect(addAccountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        health: existingAccount.health,
        status: 'expired',
        status_reason: existingAccount.status_reason,
      }),
      expect.any(Array),
    );
    expect(clearFailureStateSpy).not.toHaveBeenCalled();
  });

  it('treats the first confirmed invalid_grant as retryable during manual quota refresh and switch messaging', async () => {
    const account = {
      id: 'first-strike-id',
      provider: 'google' as const,
      email: 'first-strike@example.com',
      token: {
        access_token: 'expired-access',
        refresh_token: 'refresh-token',
        expires_in: 3600,
        expiry_timestamp: 1,
        token_type: 'Bearer',
      },
      created_at: 1,
      last_used: 1,
      status: 'active' as const,
      is_active: false,
    };
    vi.spyOn(CloudAccountRepo, 'getAccount').mockResolvedValue(account);
    const statusSpy = vi.spyOn(CloudAccountRepo, 'setAccountStatus').mockResolvedValue();
    const refreshError = new OAuthTokenRefreshError(
      'invalid_grant',
      400,
      'default',
      'expired or revoked',
    );
    vi.spyOn(CloudAccountRefreshService, 'refreshAccessToken').mockRejectedValue(refreshError);

    await expect(refreshAccountQuotaForDesktop('first-strike-id')).rejects.toBe(refreshError);
    expect(statusSpy).not.toHaveBeenCalledWith('first-strike-id', 'expired', expect.anything());
    expect(formatSwitchRefreshError(refreshError)).toContain('Retry later');
    expect(formatSwitchRefreshError(refreshError)).not.toContain('re-login');
  });

  it('marks manual refresh as reauthorization-required only after the coordinator blocks it', async () => {
    const account = {
      id: 'blocked-id',
      provider: 'google' as const,
      email: 'blocked@example.com',
      token: {
        access_token: 'expired-access',
        refresh_token: 'refresh-token',
        expires_in: 3600,
        expiry_timestamp: 1,
        token_type: 'Bearer',
      },
      created_at: 1,
      last_used: 1,
      status: 'active' as const,
      is_active: false,
    };
    vi.spyOn(CloudAccountRepo, 'getAccount').mockResolvedValue(account);
    const statusSpy = vi.spyOn(CloudAccountRepo, 'setAccountStatus').mockResolvedValue();
    const refreshError = new CloudAccountRefreshBlockedError('blocked-id');
    vi.spyOn(CloudAccountRefreshService, 'refreshAccessToken').mockRejectedValue(refreshError);

    await expect(refreshAccountQuotaForDesktop('blocked-id')).rejects.toMatchObject({
      code: 'CLOUD_ACCOUNT_LOGIN_EXPIRED',
    });
    expect(statusSpy).toHaveBeenCalledWith(
      'blocked-id',
      'expired',
      CLOUD_ACCOUNT_REAUTH_REQUIRED_REASON,
      expect.any(Function),
    );
    expect(formatSwitchRefreshError(refreshError)).toContain('re-login');
  });
});

describe('syncLocalAccount ORPC error mapping', () => {
  it('maps missing IDE account guidance to a bad request error regardless of message casing', () => {
    const error = toSyncLocalAccountORPCError(
      new Error(
        'No cloud account found in IDE. Please login to a Google account in Antigravity IDE first.',
      ),
    );

    expect(error.code).toBe('BAD_REQUEST');
    expect(error.status).toBe(400);
  });

  it('maps unsupported agy CLI sync to a bad request error', () => {
    const error = toSyncLocalAccountORPCError(new Error(AGY_SYNC_FROM_IDE_UNSUPPORTED_MESSAGE));

    expect(error.code).toBe('BAD_REQUEST');
    expect(error.status).toBe(400);
  });

  it('preserves re-login guidance as an actionable unauthorized error', () => {
    const error = toSyncLocalAccountORPCError(
      new Error(
        'Failed to validate token with Google API. The token may be expired. Please re-login in Antigravity IDE.',
      ),
    );

    expect(error.code).toBe('UNAUTHORIZED');
    expect(error.status).toBe(401);
    expect(error.data).toEqual({ syncCode: 'reauth-required' });
  });
});

describe('cloud switch fail-fast path', () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('should fail fast without rollback or forced restart when inject fails', async () => {
    vi.resetModules();

    const applyDeviceProfileMock = vi.fn();
    const startAntigravityMock = vi.fn(async () => undefined);
    const recordSwitchFailureMock = vi.fn();
    const recordSwitchSuccessMock = vi.fn();
    const compareAndUpdateTokenMock = vi.fn(async () => true);
    const refreshAntigravityProcessCacheMock = vi.fn(async () => undefined);
    const refreshAccessTokenMock = vi.fn(async () => ({
      access_token: 'refreshed-access',
      expires_in: 3600,
      token_type: 'Bearer',
      oauth_client_key: 'custom_a',
    }));

    const account = {
      id: 'acc-1',
      email: 'cloud@test.dev',
      name: 'Cloud User',
      provider: 'google' as const,
      token: {
        access_token: 'access',
        refresh_token: 'refresh',
        expires_in: 3600,
        expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
        token_type: 'Bearer',
        email: 'cloud@test.dev',
      },
      created_at: Math.floor(Date.now() / 1000),
      last_used: Math.floor(Date.now() / 1000),
      device_profile: {
        machineId: 'target-machine',
        macMachineId: 'target-mac',
        devDeviceId: 'target-dev',
        sqmId: '{TARGET-SQM}',
      },
    };

    vi.doMock('@/modules/cloud-account/persistence/cloudHandler', () => ({
      CloudAccountRepo: {
        getAccount: vi.fn(async () => account),
        compareAndUpdateToken: compareAndUpdateTokenMock,
        updateLastUsed: vi.fn(),
        setActive: vi.fn(),
      },
    }));

    vi.doMock('@/modules/cloud-account/persistence/cloud-account-device-binding-store', () => ({
      CloudAccountDeviceBindingStore: {
        setDeviceBinding: vi.fn(),
      },
    }));

    vi.doMock('@/modules/cloud-account/persistence/cloud-account-settings-store', () => ({
      CloudAccountSettingsStore: {
        getSetting: vi.fn(() => 'en'),
        setActiveForTarget: vi.fn(),
      },
    }));

    vi.doMock('@/modules/antigravity-runtime/credentials/clientAccountWrite', () => ({
      resolveClientAccountStorage: vi.fn(async () => 'sqlite'),
      prepareClientAccountWrite: vi.fn(async () => ({
        storage: 'sqlite',
        write: vi.fn(async () => {
          throw new Error('inject_failed');
        }),
      })),
    }));

    vi.doMock('@/modules/identity-profile/ipc/handler', () => ({
      applyDeviceProfile: applyDeviceProfileMock,
      ensureGlobalOriginalFromCurrentStorage: vi.fn(),
      ensureIdentityProfileStorage: vi.fn(),
      generateDeviceProfile: vi.fn(() => account.device_profile),
      isIdentityProfileApplyEnabled: vi.fn(() => true),
      readCurrentDeviceProfile: vi.fn(() => ({
        machineId: 'prev-machine',
        macMachineId: 'prev-mac',
        devDeviceId: 'prev-dev',
        sqmId: '{PREV-SQM}',
      })),
      syncTelemetryServiceMachineIdValue: vi.fn(),
    }));

    vi.doMock('@/modules/antigravity-runtime/stop', () => ({
      stopFromContext: vi.fn(async () => undefined),
    }));
    vi.doMock('@/modules/antigravity-runtime/launch', () => ({
      startFromContext: startAntigravityMock,
    }));
    vi.doMock('@/modules/antigravity-runtime/ipc/handler', () => ({
      closeAntigravity: vi.fn(async () => undefined),
      isProcessRunning: vi.fn(async () => true),
      startAntigravity: startAntigravityMock,
      _waitForProcessExit: vi.fn(async () => undefined),
    }));

    vi.doMock('@/modules/antigravity-runtime/switch/switchMetrics', () => ({
      recordSwitchFailure: recordSwitchFailureMock,
      recordSwitchSuccess: recordSwitchSuccessMock,
    }));

    vi.doMock('@/modules/app-shell/ipc/tray/handler', () => ({
      refreshTrayAccount: vi.fn(),
    }));

    vi.doMock('../../shared/platform/paths', () => ({
      getAntigravityDbPaths: () => [],
      getCloudAccountsDbPath: () => 'mock-cloud-db',
      refreshAntigravityProcessCache: refreshAntigravityProcessCacheMock,
    }));
    vi.doMock('@/shared/platform/paths', () => ({
      getAntigravityDbPaths: () => [],
      getCloudAccountsDbPath: () => 'mock-cloud-db',
      refreshAntigravityProcessCache: refreshAntigravityProcessCacheMock,
    }));

    vi.doMock('../../shared/logging/logger', () => ({
      logger: {
        shareable: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      },
    }));

    vi.doMock('@/modules/cloud-account/services/GoogleAPIService', () => ({
      GoogleAPIService: {
        refreshAccessToken: refreshAccessTokenMock,
        normalizeRefreshedOAuthClientKey: vi.fn(
          (_currentToken: unknown, refreshedClientKey?: string) => refreshedClientKey,
        ),
      },
    }));

    vi.doMock('electron', () => ({
      shell: {
        openExternal: vi.fn(),
      },
    }));

    const { switchCloudAccountCore: switchCloudAccount } =
      await import('@/modules/cloud-account/services/cloud-account-switch.service');
    const expectedToken = { ...account.token };
    await expect(switchCloudAccount('acc-1')).rejects.toMatchObject({
      switchCode: 'target-write-failed',
    });

    expect(refreshAccessTokenMock).toHaveBeenCalledWith('refresh', undefined, undefined);
    expect(refreshAntigravityProcessCacheMock).not.toHaveBeenCalled();
    expect(compareAndUpdateTokenMock).toHaveBeenCalledWith(
      'acc-1',
      expectedToken,
      expect.objectContaining({
        access_token: 'refreshed-access',
        expiry_timestamp: expect.any(Number),
      }),
      expect.any(Function),
      true,
    );
    expect(applyDeviceProfileMock).toHaveBeenCalledTimes(1);
    expect(applyDeviceProfileMock).toHaveBeenCalledWith(account.device_profile, undefined, {
      userDataDir: '/fixture/data',
    });
    expect(startAntigravityMock).not.toHaveBeenCalled();
    expect(recordSwitchFailureMock).toHaveBeenCalledWith(
      'cloud',
      'perform_switch_failed',
      expect.stringContaining('inject_failed'),
    );
    expect(recordSwitchSuccessMock).not.toHaveBeenCalled();
  });
});

describe('cloud oauth client key backfill', () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('marks Classic active from target state when credential store mode has no SQLite account email', async () => {
    const accounts = [
      {
        id: 'acc-1',
        provider: 'google' as const,
        email: 'first@test.dev',
        token: {
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          expires_in: 3600,
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'Bearer',
          email: 'first@test.dev',
          oauth_client_key: 'custom_a',
        },
        created_at: Math.floor(Date.now() / 1000),
        last_used: Math.floor(Date.now() / 1000),
      },
      {
        id: 'acc-2',
        provider: 'google' as const,
        email: 'second@test.dev',
        token: {
          access_token: 'access-2',
          refresh_token: 'refresh-2',
          expires_in: 3600,
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'Bearer',
          email: 'second@test.dev',
          oauth_client_key: 'custom_a',
        },
        created_at: Math.floor(Date.now() / 1000),
        last_used: Math.floor(Date.now() / 1000),
      },
    ];

    vi.doMock('@/modules/cloud-account/persistence/cloudHandler', () => ({
      CloudAccountRepo: {
        getAccounts: vi.fn(async () => accounts),
        updateToken: vi.fn(),
      },
    }));

    vi.doMock('@/modules/cloud-account/persistence/cloud-account-settings-store', () => ({
      CloudAccountSettingsStore: {
        getActiveAccountIdForTarget: vi.fn((target: string) =>
          target === 'classic' ? 'acc-2' : '',
        ),
        getSetting: vi.fn((key: string, defaultValue: unknown) => {
          if (key === 'oauth_client_key_backfill_v1_done') {
            return true;
          }
          return defaultValue;
        }),
        setSetting: vi.fn(),
      },
    }));

    vi.doMock('@/modules/antigravity-runtime/credentials/clientAccountWrite', () => ({
      resolveClientAccountStorage: vi.fn(async () => 'credential-store'),
      prepareClientAccountWrite: vi.fn(async () => ({
        storage: 'credential-store',
        write: vi.fn(async () => undefined),
      })),
    }));

    vi.doMock('@/modules/cloud-account/services/GoogleAPIService', () => ({
      GoogleAPIService: {
        setActiveOAuthClientKey: vi.fn(),
        getActiveOAuthClientKey: vi.fn(() => 'custom_a'),
      },
    }));

    vi.doMock('../../shared/logging/logger', () => ({
      logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      },
    }));
    vi.doMock('@/modules/app-shell/ipc/tray/handler', () => ({ refreshTrayAccount: vi.fn() }));
    vi.doMock('@/modules/identity-profile/ipc/handler', () => ({
      ensureGlobalOriginalFromCurrentStorage: vi.fn(),
      ensureIdentityProfileStorage: vi.fn(),
      generateDeviceProfile: vi.fn(),
      getStorageDirectoryPath: vi.fn(() => ''),
      isIdentityProfileApplyEnabled: vi.fn(() => false),
      loadGlobalOriginalProfile: vi.fn(),
      readCurrentDeviceProfile: vi.fn(),
      saveGlobalOriginalProfile: vi.fn(),
    }));
    vi.doMock('../../shared/platform/paths', () => ({
      getAntigravityDbPaths: () => [],
      getCloudAccountsDbPath: () => 'mock-cloud-db',
      refreshAntigravityProcessCache: () => Promise.resolve(),
    }));
    vi.doMock('@/modules/antigravity-runtime/switch/switchGuard', () => ({
      runWithSwitchGuard: async (_owner: string, fn: () => Promise<void>) => fn(),
    }));
    vi.doMock('@/modules/antigravity-runtime/switch/switchFlow', () => ({
      executeSwitchFlow: vi.fn(),
    }));
    vi.doMock('electron', () => ({ shell: { openExternal: vi.fn() } }));

    vi.mocked(resolveClientAccountStorage).mockResolvedValue('credential-store');
    const { cloudAccountListService } =
      await import('@/modules/cloud-account/services/cloud-account-list.service');
    const listedAccounts = await cloudAccountListService.listViews();

    expect(listedAccounts.find((account) => account.id === 'acc-1')?.is_active_classic).toBe(false);
    expect(listedAccounts.find((account) => account.id === 'acc-2')?.is_active_classic).toBe(true);
  });

  it('keeps Classic credential-store active target when SQLite still reports previous email', async () => {
    const accounts = [
      {
        id: 'acc-1',
        provider: 'google' as const,
        email: 'previous@test.dev',
        token: {
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          expires_in: 3600,
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'Bearer',
          email: 'previous@test.dev',
          oauth_client_key: 'custom_a',
        },
        created_at: Math.floor(Date.now() / 1000),
        last_used: Math.floor(Date.now() / 1000),
      },
      {
        id: 'acc-2',
        provider: 'google' as const,
        email: 'target@test.dev',
        token: {
          access_token: 'access-2',
          refresh_token: 'refresh-2',
          expires_in: 3600,
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'Bearer',
          email: 'target@test.dev',
          oauth_client_key: 'custom_a',
        },
        created_at: Math.floor(Date.now() / 1000),
        last_used: Math.floor(Date.now() / 1000),
      },
    ];

    vi.doMock('@/modules/cloud-account/persistence/cloudHandler', () => ({
      CloudAccountRepo: {
        getAccounts: vi.fn(async () => accounts),
        updateToken: vi.fn(),
      },
    }));

    vi.doMock('@/modules/cloud-account/persistence/cloud-account-settings-store', () => ({
      CloudAccountSettingsStore: {
        getActiveAccountIdForTarget: vi.fn((target: string) =>
          target === 'classic' ? 'acc-2' : '',
        ),
        getSetting: vi.fn((key: string, defaultValue: unknown) => {
          if (key === 'oauth_client_key_backfill_v1_done') {
            return true;
          }
          return defaultValue;
        }),
        setSetting: vi.fn(),
      },
    }));

    vi.doMock('@/modules/antigravity-runtime/credentials/clientAccountWrite', () => ({
      resolveClientAccountStorage: vi.fn(async () => 'credential-store'),
      prepareClientAccountWrite: vi.fn(async () => ({
        storage: 'credential-store',
        write: vi.fn(async () => undefined),
      })),
    }));

    vi.doMock('@/modules/account/persistence/antigravity-state-database', () => ({
      getCurrentAccountInfo: vi.fn((target: string) => {
        if (target === 'classic') {
          return { isAuthenticated: true, email: 'previous@test.dev' };
        }
        return { isAuthenticated: false, email: '' };
      }),
    }));

    vi.doMock('@/modules/cloud-account/services/GoogleAPIService', () => ({
      GoogleAPIService: {
        setActiveOAuthClientKey: vi.fn(),
        getActiveOAuthClientKey: vi.fn(() => 'custom_a'),
      },
    }));

    vi.doMock('../../shared/logging/logger', () => ({
      logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      },
    }));
    vi.doMock('@/modules/app-shell/ipc/tray/handler', () => ({ refreshTrayAccount: vi.fn() }));
    vi.doMock('@/modules/identity-profile/ipc/handler', () => ({
      ensureGlobalOriginalFromCurrentStorage: vi.fn(),
      ensureIdentityProfileStorage: vi.fn(),
      generateDeviceProfile: vi.fn(),
      getStorageDirectoryPath: vi.fn(() => ''),
      isIdentityProfileApplyEnabled: vi.fn(() => false),
      loadGlobalOriginalProfile: vi.fn(),
      readCurrentDeviceProfile: vi.fn(),
      saveGlobalOriginalProfile: vi.fn(),
    }));
    vi.doMock('../../shared/platform/paths', () => ({
      getAntigravityDbPaths: () => [],
      getCloudAccountsDbPath: () => 'mock-cloud-db',
      refreshAntigravityProcessCache: () => Promise.resolve(),
    }));
    vi.doMock('@/modules/antigravity-runtime/switch/switchGuard', () => ({
      runWithSwitchGuard: async (_owner: string, fn: () => Promise<void>) => fn(),
    }));
    vi.doMock('@/modules/antigravity-runtime/switch/switchFlow', () => ({
      executeSwitchFlow: vi.fn(),
    }));
    vi.doMock('electron', () => ({ shell: { openExternal: vi.fn() } }));

    vi.mocked(resolveClientAccountStorage).mockResolvedValue('credential-store');
    const { cloudAccountListService } =
      await import('@/modules/cloud-account/services/cloud-account-list.service');
    const listedAccounts = await cloudAccountListService.listViews();

    expect(listedAccounts.find((account) => account.id === 'acc-1')?.is_active_classic).toBe(false);
    expect(listedAccounts.find((account) => account.id === 'acc-2')?.is_active_classic).toBe(true);
  });

  it('backfills missing oauth_client_key with active non-enterprise client', async () => {
    const updateTokenMock = vi.fn(async () => undefined);
    const setSettingMock = vi.fn();
    const accounts = [
      {
        id: 'acc-1',
        provider: 'google' as const,
        email: 'legacy@test.dev',
        token: {
          access_token: 'access',
          refresh_token: 'refresh',
          expires_in: 3600,
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'Bearer',
          email: 'legacy@test.dev',
        },
        created_at: Math.floor(Date.now() / 1000),
        last_used: Math.floor(Date.now() / 1000),
      },
    ];

    vi.doMock('@/modules/cloud-account/persistence/cloudHandler', () => ({
      CloudAccountRepo: {
        getAccounts: vi.fn(async () => accounts),
        updateToken: updateTokenMock,
      },
    }));

    vi.doMock('@/modules/cloud-account/persistence/cloud-account-settings-store', () => ({
      CloudAccountSettingsStore: {
        getActiveAccountIdForTarget: vi.fn(() => ''),
        getSetting: vi.fn((key: string, defaultValue: unknown) => {
          if (key === 'oauth_client_key_backfill_v1_done') {
            return false;
          }
          if (key === 'active_oauth_client_key') {
            return 'custom_a';
          }
          return defaultValue;
        }),
        setSetting: setSettingMock,
      },
    }));

    vi.doMock('@/modules/antigravity-runtime/credentials/clientAccountWrite', () => ({
      resolveClientAccountStorage: vi.fn(async () => 'sqlite'),
      prepareClientAccountWrite: vi.fn(async () => ({
        storage: 'sqlite',
        write: vi.fn(async () => undefined),
      })),
    }));

    const setActiveOAuthClientKeyMock = vi.fn();
    const getActiveOAuthClientKeyMock = vi.fn(() => 'custom_a');
    vi.doMock('@/modules/cloud-account/services/GoogleAPIService', () => ({
      GoogleAPIService: {
        setActiveOAuthClientKey: setActiveOAuthClientKeyMock,
        getActiveOAuthClientKey: getActiveOAuthClientKeyMock,
      },
    }));

    vi.doMock('../../shared/logging/logger', () => ({
      logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      },
    }));
    vi.doMock('@/modules/app-shell/ipc/tray/handler', () => ({ refreshTrayAccount: vi.fn() }));
    vi.doMock('@/modules/identity-profile/ipc/handler', () => ({
      ensureGlobalOriginalFromCurrentStorage: vi.fn(),
      ensureIdentityProfileStorage: vi.fn(),
      generateDeviceProfile: vi.fn(),
      getStorageDirectoryPath: vi.fn(() => ''),
      isIdentityProfileApplyEnabled: vi.fn(() => false),
      loadGlobalOriginalProfile: vi.fn(),
      readCurrentDeviceProfile: vi.fn(),
      saveGlobalOriginalProfile: vi.fn(),
    }));
    vi.doMock('../../shared/platform/paths', () => ({
      getAntigravityDbPaths: () => [],
      getCloudAccountsDbPath: () => 'mock-cloud-db',
      refreshAntigravityProcessCache: () => Promise.resolve(),
    }));
    vi.doMock('@/modules/antigravity-runtime/switch/switchGuard', () => ({
      runWithSwitchGuard: async (_owner: string, fn: () => Promise<void>) => fn(),
    }));
    vi.doMock('@/modules/antigravity-runtime/switch/switchFlow', () => ({
      executeSwitchFlow: vi.fn(),
    }));
    vi.doMock('electron', () => ({ shell: { openExternal: vi.fn() } }));

    const { cloudAccountListService } =
      await import('@/modules/cloud-account/services/cloud-account-list.service');
    await cloudAccountListService.listViews();

    expect(setActiveOAuthClientKeyMock).toHaveBeenCalledWith('custom_a');
    expect(updateTokenMock).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        oauth_client_key: 'custom_a',
      }),
      expect.any(Function),
    );
    expect(setSettingMock).toHaveBeenCalledWith('oauth_client_key_backfill_v1_done', true);
  });

  it('skips enterprise backfill for legacy account without project_id', async () => {
    const updateTokenMock = vi.fn(async () => undefined);
    const setSettingMock = vi.fn();
    const accounts = [
      {
        id: 'acc-legacy',
        provider: 'google' as const,
        email: 'legacy-enterprise@test.dev',
        token: {
          access_token: 'access',
          refresh_token: 'refresh',
          expires_in: 3600,
          expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'Bearer',
          email: 'legacy-enterprise@test.dev',
        },
        created_at: Math.floor(Date.now() / 1000),
        last_used: Math.floor(Date.now() / 1000),
      },
    ];

    vi.doMock('@/modules/cloud-account/persistence/cloudHandler', () => ({
      CloudAccountRepo: {
        getAccounts: vi.fn(async () => accounts),
        updateToken: updateTokenMock,
      },
    }));

    vi.doMock('@/modules/cloud-account/persistence/cloud-account-settings-store', () => ({
      CloudAccountSettingsStore: {
        getActiveAccountIdForTarget: vi.fn(() => ''),
        getSetting: vi.fn((key: string, defaultValue: unknown) => {
          if (key === 'oauth_client_key_backfill_v1_done') {
            return false;
          }
          if (key === 'active_oauth_client_key') {
            return 'antigravity_enterprise';
          }
          return defaultValue;
        }),
        setSetting: setSettingMock,
      },
    }));

    vi.doMock('@/modules/antigravity-runtime/credentials/clientAccountWrite', () => ({
      resolveClientAccountStorage: vi.fn(async () => 'sqlite'),
      prepareClientAccountWrite: vi.fn(async () => ({
        storage: 'sqlite',
        write: vi.fn(async () => undefined),
      })),
    }));

    vi.doMock('@/modules/cloud-account/services/GoogleAPIService', () => ({
      GoogleAPIService: {
        setActiveOAuthClientKey: vi.fn(),
        getActiveOAuthClientKey: vi.fn(() => 'antigravity_enterprise'),
      },
    }));

    vi.doMock('../../shared/logging/logger', () => ({
      logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      },
    }));
    vi.doMock('@/modules/app-shell/ipc/tray/handler', () => ({ refreshTrayAccount: vi.fn() }));
    vi.doMock('@/modules/identity-profile/ipc/handler', () => ({
      ensureGlobalOriginalFromCurrentStorage: vi.fn(),
      ensureIdentityProfileStorage: vi.fn(),
      generateDeviceProfile: vi.fn(),
      getStorageDirectoryPath: vi.fn(() => ''),
      isIdentityProfileApplyEnabled: vi.fn(() => false),
      loadGlobalOriginalProfile: vi.fn(),
      readCurrentDeviceProfile: vi.fn(),
      saveGlobalOriginalProfile: vi.fn(),
    }));
    vi.doMock('../../shared/platform/paths', () => ({
      getAntigravityDbPaths: () => [],
      getCloudAccountsDbPath: () => 'mock-cloud-db',
      refreshAntigravityProcessCache: () => Promise.resolve(),
    }));
    vi.doMock('@/modules/antigravity-runtime/switch/switchGuard', () => ({
      runWithSwitchGuard: async (_owner: string, fn: () => Promise<void>) => fn(),
    }));
    vi.doMock('@/modules/antigravity-runtime/switch/switchFlow', () => ({
      executeSwitchFlow: vi.fn(),
    }));
    vi.doMock('electron', () => ({ shell: { openExternal: vi.fn() } }));

    const { cloudAccountListService } =
      await import('@/modules/cloud-account/services/cloud-account-list.service');
    await cloudAccountListService.listViews();

    expect(updateTokenMock).not.toHaveBeenCalled();
    expect(setSettingMock).toHaveBeenCalledWith('oauth_client_key_backfill_v1_done', true);
  });
});

vi.mock('@/modules/antigravity-runtime/launchContext', async () => {
  const { switchContext } = await import('../support/runtime-switch-fixture');
  return {
    prepareLaunchContext: vi.fn(async (target: 'classic' | 'ide') => ({
      ...switchContext,
      target,
    })),
  };
});
