import { beforeEach, expect, it, vi } from 'vitest';
import { setMacOSKeychain } from '@/modules/antigravity-runtime/credentials/macosKeychainRead';
import { securityAddLine } from '@/modules/antigravity-runtime/credentials/macosSecurityAdd';

const native = vi.hoisted(() => ({
  getPassword: vi.fn(),
  deletePassword: vi.fn(),
  setPassword: vi.fn(),
}));
const add = vi.hoisted(() => vi.fn());
const securityDelete = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => vi.fn());
const nativeWrite = vi.hoisted(() => vi.fn());
const nativeDelete = vi.hoisted(() => vi.fn());
const denied = vi.hoisted(() => Symbol('denied'));
vi.mock('keytar', () => ({ default: native }));
vi.mock('@/shared/security/mac-keychain-query', () => ({ denied, queryMacKeychain: query }));
vi.mock('@/modules/antigravity-runtime/credentials/macosSecurityAdd', async (original) => ({
  ...(await original<
    typeof import('@/modules/antigravity-runtime/credentials/macosSecurityAdd')
  >()),
  addWithSecurity: add,
  deleteWithSecurity: securityDelete,
}));
vi.mock('@/modules/antigravity-runtime/credentials/macosKeychainNativeWrite', () => ({
  writeMacOSKeychainNative: nativeWrite,
  deleteMacOSKeychainNative: nativeDelete,
}));

const next = 'go-keyring-base64:bmV3';
let current: string | null;
beforeEach(() => {
  current = 'previous';
  native.getPassword.mockReset().mockImplementation(async () => current);
  native.deletePassword.mockReset().mockImplementation(async () => {
    current = null;
    return true;
  });
  native.setPassword
    .mockReset()
    .mockImplementation(async (_s: string, _a: string, value: string) => {
      current = value;
    });
  add.mockReset().mockResolvedValue(false);
  securityDelete.mockReset().mockResolvedValue(true);
  query.mockReset().mockImplementation(async () => current);
  nativeWrite.mockReset().mockResolvedValue(false);
  nativeDelete.mockReset().mockResolvedValue(false);
});

it('creates through stdin only after saving and deleting the previous item', async () => {
  add.mockImplementationOnce(async () => {
    expect(current).toBeNull();
    current = next;
    return true;
  });
  await setMacOSKeychain(next);
  expect(add).toHaveBeenCalledExactlyOnceWith(securityAddLine(next));
  expect(native.setPassword).not.toHaveBeenCalled();
  expect(current).toBe(next);
});

it('falls back to the Security.framework native writer after the CLI path', async () => {
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
  securityDelete.mockImplementationOnce(async () => {
    current = null;
    return true;
  });
  nativeWrite.mockImplementationOnce(async (_account: string, value: string) => {
    expect(current).toBeNull();
    current = value;
    return true;
  });

  try {
    await setMacOSKeychain(next);
  } finally {
    platform.mockRestore();
  }

  expect(native.getPassword).not.toHaveBeenCalled();
  expect(native.setPassword).not.toHaveBeenCalled();
  expect(securityDelete).toHaveBeenCalledWith('antigravity');
  expect(nativeDelete).toHaveBeenCalledExactlyOnceWith('antigravity');
  expect(nativeWrite).toHaveBeenCalledExactlyOnceWith('antigravity', next);
  expect(add).toHaveBeenCalledExactlyOnceWith(securityAddLine(next));
  expect(current).toBe(next);
});

it('uses the native delete before rebuilding through security stdin', async () => {
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
  nativeDelete.mockImplementationOnce(async () => {
    current = null;
    return true;
  });
  add.mockImplementationOnce(async () => {
    expect(current).toBeNull();
    current = next;
    return true;
  });

  try {
    await setMacOSKeychain(next);
  } finally {
    platform.mockRestore();
  }

  expect(nativeDelete).toHaveBeenCalledExactlyOnceWith('antigravity');
  expect(securityDelete).not.toHaveBeenCalled();
  expect(add).toHaveBeenCalledExactlyOnceWith(securityAddLine(next));
});

it('bounds the complete input line and excludes interactive command separators', () => {
  const line = securityAddLine(next)!;
  expect(line).not.toContain(' -U');
  const full = next + 'a'.repeat(3900 - line.length);
  expect(securityAddLine(full)).toHaveLength(3900);
  expect(securityAddLine(full + 'a')).toBeNull();
  expect(securityAddLine(next + '\nquit')).toBeNull();
});

it('does not delete on backup failure', async () => {
  native.getPassword.mockRejectedValueOnce(new Error('private'));
  query.mockResolvedValueOnce(denied);
  await expect(setMacOSKeychain(next)).rejects.toMatchObject({ outcome: 'unchanged' });
  expect(native.deletePassword).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
});

it('uses the security CLI when keytar cannot read an apple-tool ACL item', async () => {
  native.getPassword.mockRejectedValueOnce(new Error('interaction not allowed'));
  add.mockImplementationOnce(async () => {
    current = next;
    return true;
  });

  await setMacOSKeychain(next);

  expect(query).toHaveBeenCalled();
  expect(securityDelete).toHaveBeenCalledWith('antigravity');
  expect(add).toHaveBeenCalledExactlyOnceWith(securityAddLine(next));
  expect(current).toBe(next);
});

it('uses the unified Keychain account without changing the primary account name', async () => {
  native.getPassword.mockRejectedValueOnce(new Error('interaction not allowed'));
  add.mockImplementationOnce(async () => {
    current = next;
    return true;
  });

  await setMacOSKeychain(next, 'antigravity-unified');

  expect(add).toHaveBeenCalledExactlyOnceWith(
    securityAddLine(next, { account: 'antigravity-unified' }),
  );
});

it('restores the exact previous value if both creation paths fail', async () => {
  nativeWrite
    .mockReset()
    .mockResolvedValueOnce(false)
    .mockImplementationOnce(async (_account, value) => {
      current = value;
      return true;
    });
  await expect(setMacOSKeychain(next)).rejects.toMatchObject({ outcome: 'restored' });
  expect(current).toBe('previous');
  expect(native.getPassword.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
    native.setPassword.mock.invocationCallOrder.at(-1)!,
  );
});

it('restores when the new item is missing on readback', async () => {
  add.mockResolvedValueOnce(true);
  await expect(setMacOSKeychain(next)).rejects.toMatchObject({ outcome: 'restored' });
  expect(current).toBe('previous');
});

it('does not overwrite an external login during recovery', async () => {
  add.mockImplementationOnce(async () => {
    current = 'external';
    return true;
  });
  await expect(setMacOSKeychain(next)).rejects.toMatchObject({ outcome: 'unconfirmed' });
  expect(current).toBe('external');
  expect(native.setPassword).not.toHaveBeenCalled();
});

it('reports failed restoration without revealing either value', async () => {
  native.setPassword.mockRejectedValue(new Error('private'));
  await expect(setMacOSKeychain(next)).rejects.toMatchObject({
    outcome: 'unconfirmed',
    message: 'macOS Keychain write failed (unconfirmed)',
  });
  expect(current).toBeNull();
});

it('accepts a committed command after timeout without writing twice', async () => {
  add.mockImplementationOnce(async () => {
    current = next;
    return false;
  });
  await setMacOSKeychain(next);
  expect(native.setPassword).not.toHaveBeenCalled();
});
