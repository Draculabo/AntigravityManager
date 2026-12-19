import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  setSecret: vi.fn(),
  writeWindowsCredential: vi.fn(),
  readWindowsCredential: vi.fn(),
  deleteCredential: vi.fn(),
  withTarget: vi.fn(),
  writeMacOSCredentialStore: vi.fn(),
}));
vi.mock('@/modules/antigravity-runtime/credentials/windowsCredentialStore', () => ({
  writeWindowsCredential: mocks.writeWindowsCredential,
  readWindowsCredential: mocks.readWindowsCredential,
}));
vi.mock('@/modules/antigravity-runtime/credentials/macosCredentialStore', () => ({
  writeMacOSCredentialStore: mocks.writeMacOSCredentialStore,
  readMacOSCredentialStore: vi.fn(),
}));
vi.mock('@napi-rs/keyring', () => ({ Entry: { withTarget: mocks.withTarget } }));

const originalPlatform = process.platform;
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { configurable: true, value: platform });
}
describe('writeAntigravityCredentialStoreToken', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.spyOn(fs, 'access').mockRejectedValue(
      Object.assign(new Error('missing'), { code: 'ENOENT' }),
    );
    mocks.writeWindowsCredential.mockResolvedValue(undefined);
    mocks.withTarget.mockReturnValue({
      setSecret: mocks.setSecret,
      deleteCredential: mocks.deleteCredential,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setPlatform(originalPlatform);
  });

  const token = {
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    expiry_timestamp: 1_900_000_000,
  };
  it('delegates macOS token installation without changing the token', async () => {
    setPlatform('darwin');
    const { writeAntigravityCredentialStoreToken } =
      await import('@/modules/antigravity-runtime/credentials/antigravityCredentialStore');
    await writeAntigravityCredentialStoreToken(token);
    expect(mocks.writeMacOSCredentialStore).toHaveBeenCalledExactlyOnceWith(token);
    expect(mocks.writeWindowsCredential).not.toHaveBeenCalled();
  });
  it('writes and reads only the active Windows Classic session when the unified marker is present', async () => {
    setPlatform('win32');
    vi.mocked(fs.access).mockResolvedValue(undefined);
    const store =
      await import('@/modules/antigravity-runtime/credentials/antigravityCredentialStore');
    const entries = new Map([['gemini:antigravity', JSON.stringify({ refresh_token: 'old' })]]);
    mocks.readWindowsCredential.mockImplementation(async (key: string) => entries.get(key) ?? null);
    mocks.writeWindowsCredential.mockImplementation(
      async (key: string, username: string, payload: string) => {
        entries.set(key, payload);
      },
    );
    expect(await store.readClientAccountToken('classic')).toBeNull();
    await store.writeAntigravityCredentialStoreToken(token);
    expect(fs.access).toHaveBeenCalledWith(
      path.join(os.homedir(), '.gemini', 'antigravity-unified-session'),
    );
    expect(mocks.writeWindowsCredential).toHaveBeenCalledExactlyOnceWith(
      'gemini:antigravity-unified',
      'antigravity-unified',
      expect.any(String),
    );
    expect(await store.readAntigravityCredentialStoreToken()).toMatchObject({
      refreshToken: 'refresh-token',
    });
    for (const target of ['ide', 'agy'] as const) {
      expect(await store.readClientAccountToken(target)).toMatchObject({ refreshToken: 'old' });
    }
  });
  it('does not update the legacy account when session detection fails', async () => {
    setPlatform('win32');
    vi.mocked(fs.access).mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }));
    const store =
      await import('@/modules/antigravity-runtime/credentials/antigravityCredentialStore');
    await expect(store.writeAntigravityCredentialStoreToken(token)).rejects.toThrow('denied');
    expect(mocks.writeWindowsCredential).not.toHaveBeenCalled();
  });
  it('updates Windows credentials without constructing a destructive native Entry', async () => {
    setPlatform('win32');
    const { writeAntigravityCredentialStoreToken } =
      await import('@/modules/antigravity-runtime/credentials/antigravityCredentialStore');
    await writeAntigravityCredentialStoreToken(token);
    expect(mocks.withTarget).not.toHaveBeenCalled();
    expect(mocks.writeWindowsCredential).toHaveBeenCalledWith(
      'gemini:antigravity',
      'antigravity',
      expect.stringContaining('"access_token":"access-token"'),
    );
    expect(mocks.setSecret).not.toHaveBeenCalled();
    expect(mocks.deleteCredential).not.toHaveBeenCalled();
  });
  it('preserves the existing native keyring entry when an update fails', async () => {
    setPlatform('win32');
    mocks.writeWindowsCredential.mockRejectedValue(new Error('native keyring update failed'));
    const { writeAntigravityCredentialStoreToken } =
      await import('@/modules/antigravity-runtime/credentials/antigravityCredentialStore');
    await expect(writeAntigravityCredentialStoreToken(token)).rejects.toThrow(
      'native keyring update failed',
    );
    expect(mocks.writeWindowsCredential).toHaveBeenCalledTimes(1);
    expect(mocks.withTarget).not.toHaveBeenCalled();
    expect(mocks.deleteCredential).not.toHaveBeenCalled();
  });
});
