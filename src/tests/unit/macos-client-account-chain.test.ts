import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs, { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { SQL } from 'drizzle-orm';
const cliIdentity = vi.hoisted(() => vi.fn<() => Promise<string | null>>());
vi.mock('@/modules/antigravity-runtime/credentials/macCliIdentity', () => ({
  readMacCliIdentity: cliIdentity,
}));
const installation = z
  .object({
    ok: z.literal(true),

    files: z.object({ accounts: z.string(), cli: z.string(), oauth: z.string() }),
  })
  .parse(
    JSON.parse(
      await readFile(`${process.cwd()}/src/tests/fixtures/macos-credential-install.json`, 'utf8'),
    ),
  );
const sqlitePayloads = z
  .object({
    oauth: z.string(),
    oauthTopic: z.string(),
    project: z.string(),
    projectTopic: z.string(),
    userStatus: z.string(),
    userStatusTopic: z.string(),
  })
  .parse(
    JSON.parse(
      await readFile(`${process.cwd()}/src/tests/fixtures/macos-client-protobuf.json`, 'utf8'),
    ),
  );
const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  rows: new Map<string, string>(),
  effects: [] as string[],
  commands: [] as string[],
  keychain: '',
  unifiedKeychain: '',
  version: '2.23.0',
  addStatus: 0,
  findStatus: 0,
  findSpawnError: false,
  failFiles: [] as string[],
  failSqlKey: '',
  failBackup: false,
  warnings: vi.fn(),
}));
const nativeWrite = vi.hoisted(() => vi.fn());
const home = '/fixture/home';
const database = '/fixture/state.vscdb';
const cliFile = `${home}/.gemini/antigravity-cli/antigravity-oauth-token`;
const classicFile = `${home}/.gemini/antigravity/antigravity-oauth-token`;
const oauthFile = `${home}/.gemini/oauth_creds.json`;
const accountsFile = `${home}/.gemini/google_accounts.json`;
vi.mock('node:os', () => ({ default: { homedir: () => '/fixture/home' } }));
vi.mock('node:path', async (original) => {
  const actual = await original<typeof import('node:path')>();
  return { ...actual, default: actual.posix };
});
vi.mock('node:fs', () => ({
  default: {
    constants: { R_OK: 4, W_OK: 2 },
    existsSync: (file: string) => state.files.has(file),
    readFileSync: (file: string) => {
      const value = state.files.get(file);
      if (value === undefined) {
        throw new Error('Missing fixture file');
      }
      return value;
    },
    mkdirSync: vi.fn(),
    writeFileSync: (file: string, value: string) => {
      state.effects.push(`write:${file}`);
      if (state.failFiles.includes(file)) {
        throw new Error('Fixture file write failed');
      }
      state.files.set(file, value);
    },
    chmodSync: (file: string, mode: number) => state.effects.push(`chmod:${file}:${mode}`),
    accessSync: vi.fn(),
    copyFileSync: (source: string, target: string) => {
      state.effects.push(`backup:${target}`);
      if (state.failBackup) {
        throw new Error('Fixture backup failed');
      }
      state.files.set(target, state.files.get(source) ?? '');
    },
  },
}));
vi.mock('@/modules/antigravity-runtime/credentials/macosSecurityAdd', () => ({
  securityAddLine: () => null,
  addWithSecurity: async () => false,
  deleteWithSecurity: async () => {
    state.commands.push('delete');
    state.keychain = '';
    state.unifiedKeychain = '';
    return true;
  },
}));
vi.mock('@/modules/antigravity-runtime/credentials/macosKeychainNativeWrite', () => ({
  writeMacOSKeychainNative: nativeWrite,
  deleteMacOSKeychainNative: async () => false,
}));
vi.mock('@/shared/security/mac-keychain-query', () => ({
  denied: Symbol('denied'),
  queryMacKeychain: async (account: string) => {
    const { default: store } = await import('keytar');
    try {
      return await store.getPassword('gemini', account);
    } catch {
      throw new Error('macOS Keychain read failed');
    }
  },
}));
vi.mock('keytar', () => ({
  default: {
    deletePassword: async () => {
      state.commands.push('delete');
      state.keychain = '';
      state.unifiedKeychain = '';
      return true;
    },
    setPassword: async (service: string, account: string, value: string) => {
      expect(service).toBe('gemini');
      expect(['antigravity', 'antigravity-unified']).toContain(account);
      state.commands.push('write');
      state.effects.push('keychain:write');
      if (state.addStatus) {
        throw new Error('synthetic denial');
      }
      if (account === 'antigravity-unified') {
        state.unifiedKeychain = value;
      } else {
        state.keychain = value;
      }
    },
    getPassword: async (service: string, account: string) => {
      expect(service).toBe('gemini');
      state.commands.push('read');
      if (state.findSpawnError) {
        throw new Error('synthetic failure');
      }
      if (account === 'antigravity-unified') {
        return state.findStatus ? null : state.unifiedKeychain || null;
      }
      expect(account).toBe('antigravity');
      return state.findStatus ? null : state.keychain || null;
    },
  },
}));
vi.mock('@/shared/logging/logger', () => ({ logger: { warn: state.warnings, info: vi.fn() } }));
vi.mock('@/shared/platform/paths', () => ({
  getAntigravityDbPaths: () => ['/fixture/state.vscdb'],
}));
vi.mock('@/modules/antigravity-runtime/utils/antigravityVersion', () => ({
  getAntigravityVersion: async () => ({
    shortVersion: state.version,
    bundleVersion: state.version,
  }),
  isCredentialStoreVersion: (version: { shortVersion: string }) =>
    Number(version.shortVersion.split('.')[0]) >= 2,
  compareVersion: (left: string, right: string) =>
    left.localeCompare(right, undefined, { numeric: true }),
}));
vi.mock('@/shared/persistence/database/dbConnection', async () => {
  const { SQLiteSyncDialect } = await import('drizzle-orm/sqlite-core');
  const keyFrom = (condition: SQL) =>
    z.tuple([z.string()]).parse(new SQLiteSyncDialect().sqlToQuery(condition).params)[0];
  const applyRow = (key: string, value?: string) => {
    state.effects.push(`sqlite:${key}`);
    if (key === state.failSqlKey) {
      throw new Error('Fixture SQL write failed');
    }
    if (value === undefined) {
      state.rows.delete(key);
    } else {
      state.rows.set(key, value);
    }
  };
  return {
    openDrizzleConnection: (_file: string, _options: object, tuning: { busyTimeoutMs: number }) => {
      state.effects.push(`sqlite-open:${tuning.busyTimeoutMs}`);
      return {
        raw: {
          close: () => state.effects.push('sqlite-close'),
          backup: async (target: string) => state.effects.push(`sqlite-backup:${target}`),
        },
        orm: {
          select: () => ({
            from: () => ({
              where: (condition: SQL) => ({
                get: () => {
                  const key = keyFrom(condition);
                  return state.rows.has(key) ? { value: state.rows.get(key) } : undefined;
                },
                all: () => {
                  const key = keyFrom(condition);
                  return state.rows.has(key) ? [{ value: state.rows.get(key) }] : [];
                },
              }),
            }),
          }),
          insert: () => ({
            values: ({ key, value }: { key: string; value: string }) => ({
              onConflictDoUpdate: () => ({ run: () => applyRow(key, value) }),
            }),
          }),
          delete: () => ({
            where: (condition: SQL) => ({ run: () => applyRow(keyFrom(condition)) }),
          }),
          transaction(callback: (transaction: unknown) => void) {
            callback(this);
          },
        },
      };
    },
  };
});
vi.mock('@/modules/antigravity-runtime/credentials/windowsCredentialStore', async (original) => ({
  ...(await original<
    typeof import('@/modules/antigravity-runtime/credentials/windowsCredentialStore')
  >()),
  readWindowsCredential: () => {
    throw new Error('Windows credentials are forbidden in this fixture');
  },
  writeWindowsCredential: () => {
    throw new Error('Windows credentials are forbidden in this fixture');
  },
  readWindowsCredentialSnapshot: () => {
    throw new Error('Windows credential recovery is forbidden in this fixture');
  },
}));
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    constructor() {
      throw new Error('Native keyring is forbidden in this fixture');
    }
  },
}));
vi.mock('koffi', () => {
  throw new Error('Native APIs are forbidden in this fixture');
});
vi.mock('@/modules/antigravity-runtime/credentials/agyCliTokenStore', () => ({
  writeAgyCliToken: () => {
    throw new Error('Generic CLI file writer is forbidden in this fixture');
  },
}));
vi.mock('@/modules/antigravity-runtime/credentials/googleOAuthCredentialStore', () => ({
  writeGoogleOAuthCredentials: () => {
    throw new Error('Generic OAuth file writer is forbidden in this fixture');
  },
}));

import { prepareClientAccountWrite } from '@/modules/antigravity-runtime/credentials/clientAccountWrite';
import {
  readAgyAccountToken,
  readClientAccountToken,
} from '@/modules/antigravity-runtime/credentials/antigravityCredentialStore';
import {
  readMacOSCredentialStore,
  syncMacOSUnifiedCredential,
} from '@/modules/antigravity-runtime/credentials/macosCredentialStore';
import { invalidateMacOSKeychainRead } from '@/modules/antigravity-runtime/credentials/macosKeychainRead';

const originalPlatform = process.platform;
const credentials = {
  email: 'fixture@example.invalid',
  name: 'Fixture',
  token: {
    access_token: 'synthetic-access',
    refresh_token: 'synthetic-refresh',
    expiry_timestamp: 1_900_000_000,
    id_token: 'synthetic-id',
    project_id: 'synthetic-project',
  },
};
const expectedPayload = {
  token: {
    access_token: 'synthetic-access',
    token_type: 'Bearer',
    refresh_token: 'synthetic-refresh',
    expiry: '2030-03-17T17:46:40.000000Z',
  },
  auth_method: 'consumer',
  id_token: 'synthetic-id',
};

beforeEach(() => {
  Object.defineProperty(process, 'platform', { configurable: true, value: 'darwin' });
  invalidateMacOSKeychainRead();
  state.files.clear();
  state.rows.clear();
  state.effects.length = 0;
  state.commands.length = 0;
  state.files.set(database, 'synthetic database');
  state.keychain = '';
  state.unifiedKeychain = '';
  state.version = '2.23.0';
  state.addStatus = 0;
  state.findStatus = 0;
  state.findSpawnError = false;
  state.failFiles = [];
  state.failSqlKey = '';
  state.failBackup = false;
  state.warnings.mockClear();
  nativeWrite.mockReset().mockImplementation(async (account: string, value: string) => {
    state.commands.push('write');
    state.effects.push('keychain:write');
    if (state.addStatus) {
      return false;
    }
    if (account === 'antigravity-unified') {
      state.unifiedKeychain = value;
    } else {
      state.keychain = value;
    }
    return true;
  });
});
afterEach(() =>
  Object.defineProperty(process, 'platform', { configurable: true, value: originalPlatform }),
);

describe('macOS account credential chain', () => {
  it('installs the complete payload and three caches in sequence without a classic readback', async () => {
    const prepared = await prepareClientAccountWrite(credentials, 'classic');
    expect(prepared.storage).toBe('credential-store');
    await prepared.write();
    const encoded = `go-keyring-base64:${Buffer.from(JSON.stringify(expectedPayload)).toString('base64')}`;
    expect(state.commands).toEqual(['read', 'delete', 'write', 'read']);
    expect(state.keychain).toBe(encoded);
    expect(
      state.effects.filter((effect) => !effect.includes('jetski-standalone-oauth-token')),
    ).toEqual([
      'keychain:write',
      `write:${classicFile}`,
      `chmod:${classicFile}:384`,
      `write:${oauthFile}`,
      `chmod:${oauthFile}:384`,
      `write:${accountsFile}`,
      `chmod:${accountsFile}:384`,
    ]);
    expect(state.files.has(cliFile)).toBe(false);
    expect(state.files.get(oauthFile)).toBe(
      JSON.stringify(
        {
          access_token: 'synthetic-access',
          refresh_token: 'synthetic-refresh',
          token_type: 'Bearer',
          expiry_date: 1_900_000_000_000,
          id_token: 'synthetic-id',
          scope:
            'https://www.googleapis.com/auth/userinfo.email openid https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.profile',
        },
        null,
        2,
      ),
    );
    expect(state.files.get(accountsFile)).toBe(
      JSON.stringify({ active: credentials.email, old: [] }, null, 2),
    );
    expect({
      ok: true,

      files: {
        cli: undefined,
        oauth: state.files.get(oauthFile),
        accounts: state.files.get(accountsFile),
      },
    }).toEqual({ ...installation, files: { ...installation.files, cli: undefined } });
  });

  it('supports five account identities across Classic, IDE and agy-cli readback', async () => {
    const accounts = Array.from({ length: 5 }, (_, index) => ({
      ...credentials,
      email: `fixture-account-${index + 1}@example.invalid`,
      token: {
        ...credentials.token,
        access_token: `synthetic-access-${index + 1}`,
        refresh_token: `synthetic-refresh-${index + 1}`,
        id_token: `synthetic-id-${index + 1}`,
        project_id: `synthetic-project-${index + 1}`,
      },
    }));

    for (const account of accounts) {
      for (const target of ['classic', 'ide', 'agy'] as const) {
        state.files.clear();
        state.rows.clear();
        state.files.set(database, 'synthetic database');
        state.keychain = '';
        state.unifiedKeychain = '';
        state.findStatus = 0;
        state.addStatus = 0;
        invalidateMacOSKeychainRead();
        if (target === 'agy') {
          cliIdentity.mockResolvedValueOnce(account.email);
        }

        await (await prepareClientAccountWrite(account, target)).write();

        invalidateMacOSKeychainRead();
        await expect(readMacOSCredentialStore(true, true)).resolves.toMatchObject({
          accessToken: account.token.access_token,
          idToken: account.token.id_token,
          refreshToken: account.token.refresh_token,
          expiryTimestamp: account.token.expiry_timestamp,
        });
      }
    }
  });

  it('preserves untrimmed fields, accepts millisecond expiry and keeps an empty root ID token', async () => {
    const input = {
      ...credentials,
      token: {
        ...credentials.token,
        access_token: ' synthetic-access ',
        expiry_timestamp: 1_900_000_000_123,
        id_token: '',
      },
    };
    await (await prepareClientAccountWrite(input, 'classic')).write();
    expect(state.files.has(cliFile)).toBe(false);
    expect(JSON.parse(state.files.get(oauthFile)!)).toMatchObject({
      expiry_date: 1_900_000_000_123,
    });
  });

  it('updates a long password in one native write', async () => {
    state.keychain = 'previous';
    const token = { ...credentials.token, access_token: `synthetic-${'a'.repeat(6000)}` };
    await (await prepareClientAccountWrite({ ...credentials, token }, 'classic')).write();
    expect(state.commands).toEqual(['read', 'delete', 'write', 'read']);
    expect(state.keychain.length).toBeGreaterThan(6000);
    expect(
      JSON.parse(Buffer.from(state.keychain.slice(18), 'base64').toString('utf8')).token
        .access_token,
    ).toBe(token.access_token);
  });

  it.each([cliFile, oauthFile, accountsFile])(
    'keeps successful Keychain installation when cache write fails: %s',
    async (file) => {
      state.failFiles = [file];
      await expect(
        (await prepareClientAccountWrite(credentials, 'classic')).write(),
      ).resolves.toBeUndefined();
      expect(state.commands).toEqual(['read', 'delete', 'write', 'read']);
      expect(state.files.has(file)).toBe(false);
      expect(state.files.has(accountsFile)).toBe(file !== oauthFile && file !== accountsFile);
    },
  );

  it('replaces a malformed account cache without preserving its previous account history', async () => {
    state.files.set(accountsFile, '{malformed');
    await (await prepareClientAccountWrite(credentials, 'classic')).write();
    expect(state.files.get(accountsFile)).toBe(
      JSON.stringify({ active: credentials.email, old: [] }, null, 2),
    );
  });

  it('fails a native write without an existing database and does not mirror files', async () => {
    state.files.delete(database);
    state.addStatus = 1;
    await expect((await prepareClientAccountWrite(credentials, 'classic')).write()).rejects.toThrow(
      'macOS Keychain write failed',
    );
    expect(state.effects).toEqual(['keychain:write']);
  });

  it('stops Classic database fallback if restoring the prior login fails', async () => {
    state.keychain = 'previous';
    state.addStatus = 1;
    await expect(
      (await prepareClientAccountWrite(credentials, 'classic')).write(),
    ).rejects.toMatchObject({
      outcome: 'unconfirmed',
    });
    expect(state.effects).toEqual(['keychain:write', 'keychain:write']);
    expect(state.files.has(cliFile)).toBe(false);
  });

  it('falls back to the existing database and ignores backup and injection failures', async () => {
    state.addStatus = 1;
    state.failBackup = true;
    state.failSqlKey = 'antigravityUnifiedStateSync.userStatus';
    await expect(
      (await prepareClientAccountWrite(credentials, 'classic')).write(),
    ).resolves.toBeUndefined();
    expect(state.effects).toEqual([
      'keychain:write',
      `backup:${database}.backup`,
      'sqlite-open:2000',
      'sqlite:antigravityUnifiedStateSync.oauthToken',
      'sqlite:antigravityUnifiedStateSync.userStatus',
      'sqlite-close',
    ]);
    expect(state.rows.has('antigravityUnifiedStateSync.oauthToken')).toBe(true);
    expect(state.files.has(cliFile)).toBe(false);
  });

  it.each(['classic', 'ide'] as const)(
    'uses sequential ORM writes for %s legacy storage',
    async (target) => {
      state.version = '1.107.0';
      state.rows.set('workspace.keep', 'keep');
      state.rows.set('google.antigravity', 'keep-cache');
      state.rows.set('antigravityAuthStatus', 'keep-auth-status');
      state.rows.set('jetskiStateSync.agentManagerInitState', 'old');
      state.rows.set('antigravityUnifiedStateSync.oauthToken', '!invalid-base64!');
      const prepared = await prepareClientAccountWrite(credentials, target);
      expect(prepared.storage).toBe('sqlite');
      await prepared.write();
      expect(state.commands).toEqual([]);
      expect(state.rows).toEqual(
        new Map([
          ['workspace.keep', 'keep'],
          ['google.antigravity', 'keep-cache'],
          ['antigravityAuthStatus', 'keep-auth-status'],
          ['antigravityUnifiedStateSync.oauthToken', sqlitePayloads.oauthTopic],
          ['antigravityUnifiedStateSync.userStatus', sqlitePayloads.userStatusTopic],
          ['antigravityUnifiedStateSync.enterprisePreferences', sqlitePayloads.projectTopic],
          ['antigravityOnboarding', 'true'],
        ]),
      );
    },
  );

  it('propagates direct SQLite failure with earlier statements retained', async () => {
    state.version = '1.0.0';
    state.failSqlKey = 'antigravityUnifiedStateSync.userStatus';
    await expect((await prepareClientAccountWrite(credentials, 'classic')).write()).rejects.toThrow(
      'Fixture SQL write failed',
    );
    expect(state.rows.has('antigravityUnifiedStateSync.oauthToken')).toBe(true);
  });

  it('attempts service-machine synchronization even when the native-write database fallback fails', async () => {
    state.addStatus = 1;
    state.failSqlKey = 'antigravityUnifiedStateSync.userStatus';
    const prepared = await prepareClientAccountWrite(
      { ...credentials, serviceMachineId: 'synthetic-machine' },
      'classic',
    );
    await expect(prepared.write()).resolves.toBeUndefined();
    expect(state.rows.get('telemetry.serviceMachineId')).toBe('synthetic-machine');
  });

  it('confirms agy after both system readback and official CLI identity match', async () => {
    cliIdentity.mockResolvedValueOnce(credentials.email);
    await (await prepareClientAccountWrite(credentials, 'agy')).write();
    expect(state.commands).toEqual(['read', 'delete', 'write', 'read', 'read']);
    expect(state.files.has(cliFile)).toBe(true);
  });

  it('writes the dedicated CLI file only for agy and preserves it for IDE', async () => {
    const prior = JSON.stringify({ refresh_token: 'prior-cli' });
    state.files.set(cliFile, prior);
    cliIdentity.mockResolvedValueOnce(credentials.email);
    await (await prepareClientAccountWrite(credentials, 'agy')).write();
    expect(state.files.get(cliFile)).toContain('synthetic-refresh');

    const agyValue = state.files.get(cliFile);
    const { syncMacOSIdeCredentialFiles } =
      await import('@/modules/antigravity-runtime/credentials/macosCredentialStore');
    syncMacOSIdeCredentialFiles(
      { ...credentials, token: { ...credentials.token, refresh_token: 'ide-refresh' } },
      '{}',
    );
    expect(state.files.get(cliFile)).toBe(agyValue);
    expect(state.files.get(oauthFile)).toContain('ide-refresh');
  });

  it('syncs an existing unified Keychain item while preserving unrelated metadata', async () => {
    state.files.set(`${home}/.gemini/antigravity-unified-session`, 'active');
    state.unifiedKeychain = `go-keyring-base64:${Buffer.from(
      JSON.stringify({ auth_method: 'consumer', keep: true, token: { stale: 'value' } }),
    ).toString('base64')}`;
    await syncMacOSUnifiedCredential(credentials);
    const decoded = JSON.parse(
      Buffer.from(state.unifiedKeychain.slice('go-keyring-base64:'.length), 'base64').toString(),
    ) as Record<string, unknown>;
    expect(decoded.keep).toBe(true);
    expect(decoded.id_token_email).toBe(credentials.email);
    expect((decoded.token as Record<string, unknown>).refresh_token).toBe(
      credentials.token.refresh_token,
    );
  });

  it('does not create unified credentials without the activation marker', async () => {
    state.unifiedKeychain = '';
    await syncMacOSUnifiedCredential(credentials);
    expect(state.unifiedKeychain).toBe('');
  });

  it('rejects a malformed active unified credential instead of replacing it blindly', async () => {
    state.files.set(`${home}/.gemini/antigravity-unified-session`, 'active');
    state.unifiedKeychain = 'go-keyring-base64:' + Buffer.from('{invalid').toString('base64');
    await expect(syncMacOSUnifiedCredential(credentials)).rejects.toThrow();
  });

  it.each(['previous@example.invalid', null])(
    'rejects an unconfirmed CLI identity (%s)',
    async (email) => {
      cliIdentity.mockResolvedValueOnce(email);
      await expect(
        (await prepareClientAccountWrite(credentials, 'agy')).write(),
      ).rejects.toMatchObject({
        processDiagnostic: { reason: 'switched-identity-unconfirmed' },
      });
    },
  );

  it('does not allow a CLI cache to confirm an agy switch when Keychain lookup fails', async () => {
    state.findStatus = 44;
    await expect((await prepareClientAccountWrite(credentials, 'agy')).write()).rejects.toThrow(
      'macOS Keychain write failed',
    );
    expect(state.files.has(cliFile)).toBe(false);
  });

  it('reads the complete identity token and prefers the CLI cache after a failed system lookup', async () => {
    state.keychain = `go-keyring-base64:${Buffer.from(JSON.stringify(expectedPayload)).toString('base64')}`;
    await expect(readMacOSCredentialStore(true)).resolves.toEqual({
      accessToken: 'synthetic-access',
      expiryTimestamp: 1900000000,
      idToken: 'synthetic-id',
      refreshToken: 'synthetic-refresh',
    });
    state.findStatus = 44;
    invalidateMacOSKeychainRead();
    state.files.set(cliFile, JSON.stringify({ token: { refresh_token: 'synthetic-cli' } }));
    state.files.set(oauthFile, JSON.stringify({ refresh_token: 'synthetic-oauth' }));
    const readFile = vi.spyOn(fs, 'readFile').mockImplementation(async (file) => {
      const value = state.files.get(String(file));
      if (value === undefined) {
        throw Object.assign(new Error('Missing fixture file'), { code: 'ENOENT' });
      }
      return value;
    });
    try {
      expect(await readClientAccountToken('agy')).toEqual({ refreshToken: 'synthetic-cli' });
    } finally {
      readFile.mockRestore();
    }
    state.files.set(cliFile, '{invalid');
    await expect(readMacOSCredentialStore(true)).resolves.toEqual({
      refreshToken: 'synthetic-oauth',
    });
  });

  it('reads the dedicated agy session on macOS without consulting Keychain', async () => {
    state.keychain = JSON.stringify({ refresh_token: 'synthetic-keychain' });
    const readAgyFile = vi
      .spyOn(fs, 'readFile')
      .mockResolvedValue(JSON.stringify({ token: { refresh_token: 'synthetic-cli' } }));
    try {
      expect(await readAgyAccountToken()).toEqual({ refreshToken: 'synthetic-cli' });
      expect(readAgyFile).toHaveBeenCalledExactlyOnceWith(cliFile, 'utf8');
      expect(state.commands).toEqual([]);
    } finally {
      readAgyFile.mockRestore();
    }
  });

  it('does not fall back to files for native load errors or malformed successful Keychain output', async () => {
    state.files.set(cliFile, JSON.stringify({ refresh_token: 'synthetic-cache' }));
    state.findSpawnError = true;
    await expect(readMacOSCredentialStore(true)).rejects.toThrow('macOS Keychain read failed');
    state.findSpawnError = false;
    invalidateMacOSKeychainRead();
    state.keychain = 'go-keyring-base64:!invalid!';
    await expect(readMacOSCredentialStore(true)).rejects.toThrow('Base64 decode failed');
  });
});
