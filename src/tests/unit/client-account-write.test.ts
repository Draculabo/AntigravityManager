import { credentials, state } from '../support/client-account-write-fixture';
import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  prepareClientAccountWrite,
  resolveClientAccountStorage,
} from '@/modules/antigravity-runtime/credentials/clientAccountWrite';
import { getAntigravityDbPaths } from '@/shared/platform/paths';
import { getAntigravityVersion } from '@/modules/antigravity-runtime/utils/antigravityVersion';
import { ProtobufUtils } from '@/shared/serialization/protobuf';
import {
  readAntigravityCredentialStoreToken,
  writeAntigravityCredentialStoreToken,
} from '@/modules/antigravity-runtime/credentials/antigravityCredentialStore';

describe('client account destination', () => {
  it('routes macOS IDE 2.6 to credentials while retaining older IDE SQLite routing', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'darwin' });
    expect(await resolveClientAccountStorage('ide')).toBe('sqlite');
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.6.0',
      bundleVersion: '2.6.0',
    });
    expect(await resolveClientAccountStorage('ide')).toBe('credential-store');
  });
  it('updates the Windows credential used by a fresh CLI session', async () => {
    const prepared = await prepareClientAccountWrite(credentials, 'agy');

    expect(prepared.storage).toBe('credential-store');
    await prepared.write();

    const payload = state.writeNativeWindows.mock.lastCall?.[2];
    expect(payload && JSON.parse(payload)).toEqual({
      token: {
        access_token: 'access',
        token_type: 'Bearer',
        refresh_token: 'refresh',
        expiry: '2027-01-15T08:00:00.000000Z',
        expires_in: 3599,
        project_id: 'project-a',
      },
      auth_method: 'consumer',
      id_token_email: 'fixture@example.org',
      id_token: 'id-token',
    });
    expect(state.writeNativeWindows).toHaveBeenCalledExactlyOnceWith(
      'gemini:antigravity',
      'antigravity',
      payload,
    );
    expect(state.readNativeWindows).toHaveBeenCalledWith('gemini:antigravity');
    expect(state.writeAgyCliToken).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.any(Function),
    );
    expect(state.writeGoogleOAuthCredentials).toHaveBeenCalledExactlyOnceWith(
      { ...credentials.token, email: credentials.email },
      { writeFile: expect.any(Function) },
    );
  });

  it('fails the Windows CLI switch when its native credential readback is stale', async () => {
    state.readNativeWindows.mockResolvedValueOnce('previous-account-payload');
    const prepared = await prepareClientAccountWrite(credentials, 'agy');

    await expect(prepared.write()).rejects.toMatchObject({
      primary: expect.objectContaining({
        message: expect.stringContaining('could not be confirmed'),
      }),
      rollback: 'succeeded',
    });
    expect(state.nativeCredential).toBeNull();
  });

  it('fails the Windows CLI switch if the native write is rejected', async () => {
    const primary = new Error('credential write failed');
    state.writeNativeWindows.mockRejectedValueOnce(primary);
    const prepared = await prepareClientAccountWrite(credentials, 'agy');

    await expect(prepared.write()).rejects.toMatchObject({ primary, rollback: 'succeeded' });
    expect(state.nativeCredential).toBeNull();
    expect(state.readNativeWindows).not.toHaveBeenCalled();
  });

  it('keeps an explicit Linux CLI switch out of the host credential store', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'linux' });
    const prepared = await prepareClientAccountWrite(credentials, 'agy');

    expect(prepared.storage).toBe('cli-session');
    await prepared.write();

    expect(state.writeNativeWindows).not.toHaveBeenCalled();
    expect(writeAntigravityCredentialStoreToken).not.toHaveBeenCalled();
    expect(state.writeAgyCliToken).toHaveBeenCalledExactlyOnceWith(expect.any(String));
    expect(state.writeGoogleOAuthCredentials).toHaveBeenCalledExactlyOnceWith({
      ...credentials.token,
      email: credentials.email,
    });
  });

  it('reports required CLI OAuth file failures without changing host credentials', async () => {
    state.writeGoogleOAuthCredentials.mockImplementationOnce(() => {
      throw new Error('file sync failed');
    });
    const prepared = await prepareClientAccountWrite(credentials, 'agy');

    await expect(prepared.write()).rejects.toThrow('file sync failed');

    expect(state.writeNativeWindows).not.toHaveBeenCalled();
    expect(writeAntigravityCredentialStoreToken).not.toHaveBeenCalled();
  });

  it('confirms complete native credentials and rejects a stale readback', async () => {
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.18.1',
      bundleVersion: '2.18.1',
    });
    const prepared = await prepareClientAccountWrite(credentials, 'classic');
    vi.mocked(readAntigravityCredentialStoreToken).mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      expiryTimestamp: 1800000000,
      idToken: 'id-token',
      projectId: 'project-a',
    });
    await prepared.write();
    expect(writeAntigravityCredentialStoreToken).toHaveBeenCalledExactlyOnceWith(
      credentials.token,
      { syncClassicOAuthFile: true },
    );
    vi.mocked(readAntigravityCredentialStoreToken).mockResolvedValue({
      accessToken: 'old-access',
      refreshToken: 'refresh',
      expiryTimestamp: 1800000000,
    });
    await expect(prepared.write()).rejects.toThrow('could not be confirmed');
  });
  it('synchronizes Windows IDE 2.6 desktop state, native credentials and standalone fallback', async () => {
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.6.0',
      bundleVersion: '2.6.0',
    });
    const pathOptions = {
      userDataDir: '/fixture/isolated-ide',
      executablePath: '/fixture/ide.exe',
    };
    const prepared = await prepareClientAccountWrite(credentials, 'ide', pathOptions);
    expect(prepared.storage).toBe('credential-store');
    await prepared.write();

    const expected = {
      token: {
        access_token: 'access',
        token_type: 'Bearer',
        refresh_token: 'refresh',
        expiry: '2027-01-15T08:00:00.000000Z',
        expires_in: 3599,
        project_id: 'project-a',
      },
      auth_method: 'consumer',
      id_token_email: 'fixture@example.org',
      id_token: 'id-token',
    };
    const nativePayload = state.writeNativeWindows.mock.lastCall?.[2];
    expect(nativePayload && JSON.parse(nativePayload)).toEqual(expected);
    expect(state.writeNativeWindows).toHaveBeenCalledExactlyOnceWith(
      'gemini:antigravity',
      'antigravity',
      nativePayload,
    );
    expect(state.readNativeWindows).toHaveBeenCalledExactlyOnceWith('gemini:antigravity');
    expect(getAntigravityDbPaths).toHaveBeenCalledWith('ide', pathOptions);
    expect(JSON.parse(state.rows.get('antigravityAuthStatus')!)).toEqual({
      name: credentials.name,
      email: credentials.email,
      apiKey: credentials.token.access_token,
    });
    expect(state.writeStandalonePayload).toHaveBeenCalledExactlyOnceWith(nativePayload);
    expect(state.prepareRecovery).toHaveBeenCalledExactlyOnceWith('/fixture/state.vscdb');
  });
  it('writes Windows IDE workspace identity to its profile without changing shared credentials', async () => {
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.9.0',
      bundleVersion: '2.9.0',
    });
    vi.mocked(readAntigravityCredentialStoreToken).mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      expiryTimestamp: 1800000000,
      idToken: 'id-token',
      projectId: 'project-a',
    });
    const pathOptions = { userDataDir: '/fixture/workspace', executablePath: '/fixture/ide.exe' };
    vi.mocked(getAntigravityDbPaths).mockReturnValue([
      '/fixture/workspace/User/globalStorage/state.vscdb',
    ]);
    const prepared = await prepareClientAccountWrite(credentials, 'ide', pathOptions, 'workspace');
    await prepared.write();
    expect(state.rows.get('antigravityAuthStatus')).toBe(
      JSON.stringify({
        name: credentials.name,
        email: credentials.email,
        apiKey: credentials.token.access_token,
      }),
    );
    expect(state.rows.get('antigravityUnifiedStateSync.oauthToken')).toBeDefined();
    expect(getAntigravityDbPaths).toHaveBeenCalledWith('ide', pathOptions);
    expect(writeAntigravityCredentialStoreToken).not.toHaveBeenCalled();
    expect(state.writeNativeWindows).not.toHaveBeenCalled();
    expect(state.writeStandalone).not.toHaveBeenCalled();
    expect(state.writeStandalonePayload).not.toHaveBeenCalled();
    expect(state.prepareRecovery).not.toHaveBeenCalled();
  });
  it('rejects an inaccessible IDE 2.6 database during preflight before touching native credentials', async () => {
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.6.0',
      bundleVersion: '2.6.0',
    });
    vi.mocked(fs.accessSync).mockImplementation(() => {
      throw new Error('access denied');
    });
    await expect(prepareClientAccountWrite(credentials, 'ide')).rejects.toThrow('access denied');
    expect(state.writeNativeWindows).not.toHaveBeenCalled();
  });
  it.each(['sqlite', 'native', 'readback', 'standalone'] as const)(
    'reports a required %s failure instead of completing a partial IDE switch',
    async (failure) => {
      vi.mocked(getAntigravityVersion).mockResolvedValue({
        shortVersion: '2.6.0',
        bundleVersion: '2.6.0',
      });
      let message = 'write failed';
      if (failure === 'sqlite') {
        state.failKey = 'antigravityAuthStatus';
      }
      if (failure === 'native') {
        message = 'native failed';
        state.writeNativeWindows.mockRejectedValueOnce(new Error(message));
      }
      if (failure === 'readback') {
        message = 'could not be confirmed';
        state.readNativeWindows.mockImplementationOnce(async () => {
          const payload = state.writeNativeWindows.mock.lastCall?.[2];
          return payload?.replace(credentials.email, 'previous@example.org') ?? null;
        });
      }
      if (failure === 'standalone') {
        message = 'standalone failed';
        state.writeStandalonePayload.mockImplementationOnce(() => {
          throw new Error(message);
        });
      }
      const prepared = await prepareClientAccountWrite(credentials, 'ide');
      await expect(prepared.write()).rejects.toThrow(message);
      if (failure === 'sqlite') {
        expect(state.writeNativeWindows).not.toHaveBeenCalled();
      }
      if (failure !== 'standalone') {
        expect(state.writeStandalonePayload).not.toHaveBeenCalled();
      }
    },
  );
  it('routes IDE, CLI and Classic versions without old-format or engine guesses', async () => {
    expect(await resolveClientAccountStorage('ide')).toBe('sqlite');
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.6.0',
      bundleVersion: '2.6.0',
    });
    expect(await resolveClientAccountStorage('ide')).toBe('credential-store');
    expect(await resolveClientAccountStorage('agy')).toBe('credential-store');
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.18.1',
      bundleVersion: '2.18.1',
    });
    expect(await resolveClientAccountStorage('classic')).toBe('credential-store');
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '1.107.0',
      bundleVersion: '1.107.0',
    });
    expect(await resolveClientAccountStorage('classic')).toBe('sqlite');
  });
  it('uses only the selected installation database when product version is unavailable', async () => {
    vi.mocked(getAntigravityVersion).mockRejectedValue(new Error('missing version'));
    expect(await resolveClientAccountStorage('classic', { userDataDir: '/fixture/data' })).toBe(
      'sqlite',
    );
    expect(getAntigravityDbPaths).toHaveBeenCalledWith('classic', { userDataDir: '/fixture/data' });
    vi.mocked(fs.existsSync).mockReturnValue(false);
    expect(await resolveClientAccountStorage('classic')).toBe('credential-store');
  });
  it('rejects credentials and inaccessible data paths before writing', async () => {
    await expect(prepareClientAccountWrite({ ...credentials, email: '' }, 'ide')).rejects.toThrow(
      'identity',
    );
    vi.mocked(fs.accessSync).mockImplementation(() => {
      throw new Error('access denied');
    });
    await expect(prepareClientAccountWrite(credentials, 'ide')).rejects.toThrow('access denied');
    expect(state.opens).not.toHaveBeenCalled();
  });
});

describe('unified client account writes', () => {
  it('synchronizes Linux IDE desktop, Agent credentials and fallback while preserving workspace routing', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.6.0',
      bundleVersion: '2.6.0',
    });
    const prepared = await prepareClientAccountWrite(credentials, 'ide');
    expect(prepared.storage).toBe('credential-store');
    await prepared.write();
    expect(JSON.parse(state.rows.get('antigravityAuthStatus')!).email).toBe(credentials.email);
    expect(state.prepareLinuxRecovery).toHaveBeenCalledExactlyOnceWith('/fixture/state.vscdb');
    expect(state.writeLinuxPayload).toHaveBeenCalledExactlyOnceWith(expect.any(String));
    expect(JSON.parse(state.writeLinuxPayload.mock.calls[0][0]).token.refresh_token).toBe(
      credentials.token.refresh_token,
    );
    expect(state.writeStandalone).toHaveBeenCalledExactlyOnceWith(credentials.token);
    expect(writeAntigravityCredentialStoreToken).not.toHaveBeenCalled();
    state.prepareLinuxRecovery.mockClear();
    state.writeLinuxPayload.mockClear();
    state.writeStandalone.mockClear();
    const workspace = await prepareClientAccountWrite(credentials, 'ide', undefined, 'workspace');
    expect(workspace.storage).toBe('sqlite');
    await workspace.write();
    expect(state.prepareLinuxRecovery).not.toHaveBeenCalled();
    expect(state.writeLinuxPayload).not.toHaveBeenCalled();
    expect(state.writeStandalone).not.toHaveBeenCalled();
  });
  it('fails Linux IDE switching when Secret Service cannot confirm the write', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    vi.mocked(getAntigravityVersion).mockResolvedValue({
      shortVersion: '2.6.0',
      bundleVersion: '2.6.0',
    });
    state.writeLinuxPayload.mockRejectedValueOnce(new Error('collection readback mismatch'));
    const prepared = await prepareClientAccountWrite(credentials, 'ide');
    await expect(prepared.write()).rejects.toThrow('collection readback mismatch');
    expect(state.writeStandalone).not.toHaveBeenCalled();
  });
  it('preserves unrelated OAuth topic rows, writes complete identity and removes stale state', async () => {
    const preserved = ProtobufUtils.createUnifiedTopicEntry(
      'otherSentinel',
      new Uint8Array([4, 5, 6]),
    );
    state.rows.set(
      'antigravityUnifiedStateSync.oauthToken',
      Buffer.from(preserved).toString('base64'),
    );
    state.rows.set('jetskiStateSync.agentManagerInitState', 'previous-user');
    state.rows.set('google.antigravity', 'previous-cache');
    state.rows.set('workspace.unrelated', 'keep');
    const prepared = await prepareClientAccountWrite(credentials, 'ide');
    await prepared.write();
    const oauth = state.rows.get('antigravityUnifiedStateSync.oauthToken')!;
    expect(
      ProtobufUtils.decodeUnifiedStateTopicEntries(new Uint8Array(Buffer.from(oauth, 'base64')))[0],
    ).toEqual({ sentinelKey: 'otherSentinel', payload: new Uint8Array([4, 5, 6]) });
    expect(ProtobufUtils.extractOAuthTokenDetailsFromUnifiedStateEntry(oauth)).toEqual({
      accessToken: 'access',
      refreshToken: 'refresh',
      expiryTimestamp: 1800000000,
      idToken: 'id-token',
      isGcpTos: true,
    });
    expect(state.rows.has('jetskiStateSync.agentManagerInitState')).toBe(false);
    expect(state.rows.has('google.antigravity')).toBe(false);
    expect(state.rows.get('workspace.unrelated')).toBe('keep');
    expect(state.rows.get('antigravityOnboarding')).toBe('true');
  });
  it('clears the previous project, captures the destination once and preserves one recovery snapshot', async () => {
    state.rows.set('antigravityUnifiedStateSync.enterprisePreferences', 'previous-project');
    const input = structuredClone(credentials);
    delete input.token.project_id;
    const prepared = await prepareClientAccountWrite(input, 'ide');
    input.token.access_token = 'changed-after-preparation';
    vi.mocked(getAntigravityDbPaths).mockReturnValue(['/other/state.vscdb']);
    await prepared.write();
    await prepared.write();
    expect(state.opens.mock.calls).toEqual([
      ['/fixture/state.vscdb'],
      ['/fixture/state.vscdb'],
      ['/fixture/state.vscdb'],
    ]);
    expect(state.backups).toHaveBeenCalledExactlyOnceWith(
      '/fixture/state.vscdb.account-switch.backup',
      expect.objectContaining({ progress: expect.any(Function) }),
    );
    expect(state.rows.has('antigravityUnifiedStateSync.enterprisePreferences')).toBe(false);
    expect(
      ProtobufUtils.extractOAuthTokenDetailsFromUnifiedStateEntry(
        state.rows.get('antigravityUnifiedStateSync.oauthToken')!,
      )?.accessToken,
    ).toBe('access');
  });
  it('rolls back all account writes when the primary store fails and never writes a recovery copy', async () => {
    state.rows.set('workspace.unrelated', 'keep');
    const previous = new Map(state.rows);
    state.failKey = 'antigravityAuthStatus';
    const prepared = await prepareClientAccountWrite(credentials, 'ide');
    await expect(prepared.write()).rejects.toThrow('write failed');
    expect(state.rows).toEqual(previous);
    expect(state.opens.mock.calls).toEqual([['/fixture/state.vscdb'], ['/fixture/state.vscdb']]);
  });
});
