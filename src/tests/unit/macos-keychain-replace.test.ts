import { beforeEach, expect, it, vi } from 'vitest';
import { setMacOSKeychain } from '@/modules/antigravity-runtime/credentials/macosKeychainRead';
import { securityAddLine } from '@/modules/antigravity-runtime/credentials/macosSecurityAdd';

const native = vi.hoisted(() => ({
  getPassword: vi.fn(),
  deletePassword: vi.fn(),
  setPassword: vi.fn(),
}));
const add = vi.hoisted(() => vi.fn());
vi.mock('keytar', () => ({ default: native }));
vi.mock('@/modules/antigravity-runtime/credentials/macosSecurityAdd', async (original) => ({
  ...(await original<
    typeof import('@/modules/antigravity-runtime/credentials/macosSecurityAdd')
  >()),
  addWithSecurity: add,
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

it('bounds the complete input line and excludes interactive command separators', () => {
  const line = securityAddLine(next)!;
  const full = next + 'a'.repeat(3900 - line.length);
  expect(securityAddLine(full)).toHaveLength(3900);
  expect(securityAddLine(full + 'a')).toBeNull();
  expect(securityAddLine(next + '\nquit')).toBeNull();
});

it('does not delete on backup failure', async () => {
  native.getPassword.mockRejectedValueOnce(new Error('private'));
  await expect(setMacOSKeychain(next)).rejects.toMatchObject({ outcome: 'unchanged' });
  expect(native.deletePassword).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
});

it('restores the exact previous value if both creation paths fail', async () => {
  native.setPassword.mockRejectedValueOnce(new Error('private'));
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
