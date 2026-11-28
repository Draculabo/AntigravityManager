import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLastClientLoginEmails } from '@/modules/cloud-account/client-login';

const runtime = vi.hoisted(() => ({
  readClientAccountToken: vi.fn(),
  readAgyAccountToken: vi.fn(),
}));

vi.mock('@/modules/antigravity-runtime', () => runtime);
vi.mock('@/modules/account/public', () => ({
  getCurrentAccountInfo: () => ({ email: '', isAuthenticated: false }),
}));
vi.mock('@/modules/cloud-account/persistence/cloud-account-settings-store', () => ({
  CloudAccountSettingsStore: { getActiveAccountIdForTarget: () => '' },
}));
vi.mock('@/modules/cloud-account/persistence/cloudHandler', () => ({
  CloudAccountRepo: { getAccount: vi.fn() },
}));

const platform = Object.getOwnPropertyDescriptor(process, 'platform');

afterEach(() => {
  if (platform) {
    Object.defineProperty(process, 'platform', platform);
  }
  vi.resetAllMocks();
});

describe('last client login display', () => {
  it('uses the Windows agy account label when there is no standalone CLI login', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' });
    runtime.readAgyAccountToken.mockResolvedValue(null);
    runtime.readClientAccountToken.mockResolvedValue({
      accountEmail: 'CLI@example.test',
      refreshToken: 'fixture-refresh',
    });

    await expect(readLastClientLoginEmails()).resolves.toEqual({
      cli: 'cli@example.test',
      desktop: null,
      ide: null,
    });
    expect(runtime.readClientAccountToken).toHaveBeenCalledWith('agy');
  });

  it('keeps using the dedicated CLI session on Linux', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'linux' });
    const claims = Buffer.from(JSON.stringify({ email: 'cli@example.test' })).toString('base64url');
    runtime.readAgyAccountToken.mockResolvedValue({
      refreshToken: 'fixture-refresh',
      idToken: `header.${claims}.signature`,
    });

    await expect(readLastClientLoginEmails()).resolves.toEqual({
      cli: 'cli@example.test',
      desktop: null,
      ide: null,
    });
  });
});
