import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLastClientLoginEmails } from '@/modules/cloud-account/client-login';

const runtime = vi.hoisted(() => ({
  readClientAccountToken: vi.fn(),
  readAgyAccountToken: vi.fn(),
  resolveClientAccountStorage: vi.fn(),
}));
const accounts = vi.hoisted(() => ({
  getCurrentAccountInfo: vi.fn(),
  getActiveAccountIdForTarget: vi.fn(),
  getAccount: vi.fn(),
}));

vi.mock('@/modules/antigravity-runtime', () => runtime);
vi.mock('@/modules/account/public', () => ({
  getCurrentAccountInfo: accounts.getCurrentAccountInfo,
}));
vi.mock('@/modules/cloud-account/persistence/cloud-account-settings-store', () => ({
  CloudAccountSettingsStore: { getActiveAccountIdForTarget: accounts.getActiveAccountIdForTarget },
}));
vi.mock('@/modules/cloud-account/persistence/cloudHandler', () => ({
  CloudAccountRepo: { getAccount: accounts.getAccount },
}));

const platform = Object.getOwnPropertyDescriptor(process, 'platform');

afterEach(() => {
  if (platform) {
    Object.defineProperty(process, 'platform', platform);
  }
  vi.resetAllMocks();
});

describe('last client login display', () => {
  it.each([
    { storage: 'credential-store', desktop: 'switched@example.test', ide: 'switched@example.test' },
    { storage: 'sqlite', desktop: null, ide: 'previous-ide@example.test' },
  ])('resolves an IDE switch with $storage storage', async ({ storage, desktop, ide }) => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' });
    runtime.resolveClientAccountStorage.mockResolvedValue(storage);
    accounts.getCurrentAccountInfo.mockImplementation((target) => ({
      email: target === 'ide' ? 'previous-ide@example.test' : 'app@example.test',
      isAuthenticated: true,
    }));
    accounts.getActiveAccountIdForTarget.mockImplementation((target) =>
      target === 'ide' ? 'switched-account' : '',
    );
    accounts.getAccount.mockResolvedValue({
      provider: 'google',
      email: 'Switched@example.test',
      is_active: true,
    });

    await expect(readLastClientLoginEmails()).resolves.toEqual({ cli: null, desktop, ide });
  });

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
