import { denied } from '@/shared/security/mac-keychain-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invalidateMacOSKeychainRead,
  readMacOSKeychain,
  setMacOSKeychain,
} from '@/modules/antigravity-runtime/credentials/macosKeychainRead';
const native = vi.hoisted(() => ({ getPassword: vi.fn(), setPassword: vi.fn() }));
vi.mock('@/modules/antigravity-runtime/credentials/macosSecurityAdd', () => ({
  securityAddLine: () => null,
}));
vi.mock('@/shared/security/mac-keychain-query', () => ({
  denied: Symbol('denied'),
  queryMacKeychain: () => native.getPassword('gemini', 'antigravity'),
}));
vi.mock('keytar', () => ({ default: native }));
beforeEach(() => {
  vi.useFakeTimers();
  invalidateMacOSKeychainRead();
  native.getPassword.mockReset();
  native.setPassword.mockReset();
});
afterEach(() => {
  invalidateMacOSKeychainRead();
  vi.useRealTimers();
});
describe('passive macOS Keychain reads', () => {
  it.each(['first', null])('shares and expires passive results (%s)', async (initial) => {
    native.getPassword.mockResolvedValueOnce(initial).mockResolvedValueOnce('next');
    const pending = readMacOSKeychain();
    expect(readMacOSKeychain()).toBe(pending);
    expect(await pending).toBe(initial);
    await vi.advanceTimersByTimeAsync(59999);
    expect(await readMacOSKeychain()).toBe(initial);
    await vi.advanceTimersByTimeAsync(1);
    expect(native.getPassword).toHaveBeenCalledExactlyOnceWith('gemini', 'antigravity');
    expect(await readMacOSKeychain()).toBe('next');
  });
  it('discards a stale result without clearing a more recent read', async () => {
    const stale = Promise.withResolvers<string>();
    const fresh = Promise.withResolvers<string>();
    native.getPassword.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    const before = readMacOSKeychain();
    await vi.waitFor(() => expect(native.getPassword).toHaveBeenCalledOnce());
    native.getPassword
      .mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('replacement')
      .mockReturnValueOnce(fresh.promise);
    await setMacOSKeychain('replacement');
    const after = readMacOSKeychain();
    stale.resolve('old');
    expect(await before).toBeNull();
    expect(readMacOSKeychain()).toBe(after);
    fresh.resolve('new');
    expect(await after).toBe('new');
  });
  it('suppresses denied probes until explicit verification or invalidation', async () => {
    native.getPassword.mockResolvedValueOnce(denied).mockResolvedValueOnce('fresh');
    expect(await readMacOSKeychain()).toBeNull();
    await vi.advanceTimersByTimeAsync(120000);
    expect(await readMacOSKeychain()).toBeNull();
    expect(native.getPassword).toHaveBeenCalledOnce();
    expect(await readMacOSKeychain(true)).toBe('fresh');
    expect(await readMacOSKeychain()).toBe('fresh');
    expect(native.getPassword).toHaveBeenCalledTimes(2);
  });
});
