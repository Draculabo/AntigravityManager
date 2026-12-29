import { addWithSecurity, deleteWithSecurity, securityAddLine } from './macosSecurityAdd';
import { deleteMacOSKeychainNative, writeMacOSKeychainNative } from './macosKeychainNativeWrite';
import { denied, queryMacKeychain } from '@/shared/security/mac-keychain-query';
import type { MacOSKeychainAccount } from '@/shared/security/mac-keychain-query';

const SERVICE = 'gemini';
type Keychain = Pick<typeof import('keytar'), 'getPassword' | 'setPassword' | 'deletePassword'>;

export class KeychainReplacementError extends Error {
  constructor(readonly outcome: 'unchanged' | 'restored' | 'unconfirmed') {
    super(`macOS Keychain write failed (${outcome})`);
  }
}

interface KeychainAccess {
  read(): Promise<string | null>;
  remove(): Promise<boolean>;
  write(value: string): Promise<boolean>;
}

async function restore(access: KeychainAccess, previous: string | null, attempted: string) {
  const current = await access.read();
  if (current === previous) {
    return true;
  }
  if (current !== null && current !== attempted) {
    return false;
  }
  if (previous === null) {
    await access.remove();
  } else {
    await access.write(previous);
  }
  return (await access.read()) === previous;
}

export async function replaceMacOSKeychain(
  value: string,
  account: MacOSKeychainAccount = 'antigravity',
): Promise<void> {
  let store: Keychain;
  let previous: string | null;
  let access: KeychainAccess;
  let securityFallback = false;
  const useSecurityFirst = process.platform === 'darwin';
  if (useSecurityFirst) {
    // Read through the CLI path when possible so a failed replacement can restore the
    // previous credential. A denied read must not prevent the delete/rebuild flow.
    securityFallback = true;
    access = {
      read: async () => {
        const current = await queryMacKeychain(account);
        if (current === denied || typeof current === 'symbol') {
          throw new Error('macOS Keychain read denied');
        }
        return current;
      },
      remove: async () => {
        if (await deleteMacOSKeychainNative(account)) {
          return true;
        }
        return deleteWithSecurity(account);
      },
      write: async (candidate) => {
        const line = securityAddLine(candidate, { account });
        if (line && (await addWithSecurity(line))) {
          return true;
        }
        return writeMacOSKeychainNative(account, candidate);
      },
    };
    previous = await access.read().catch(() => null);
  } else {
    try {
      store = (await import('keytar')).default;
      previous = await store.getPassword(SERVICE, account);
      if (previous === value) {
        return;
      }
      access = {
        read: () => store.getPassword(SERVICE, account),
        remove: async () => store.deletePassword(SERVICE, account),
        write: async (candidate) => {
          await store.setPassword(SERVICE, account, candidate);
          return true;
        },
      };
    } catch {
      const queried = await queryMacKeychain(account).catch(() => denied);
      if (queried === denied || typeof queried === 'symbol') {
        throw new KeychainReplacementError('unchanged');
      }
      previous = queried;
      securityFallback = true;
      access = {
        read: async () => {
          const current = await queryMacKeychain(account);
          if (current === denied || typeof current === 'symbol') {
            throw new Error('macOS Keychain read denied');
          }
          return current;
        },
        remove: () => deleteWithSecurity(account),
        write: async (candidate) => {
          const line = securityAddLine(candidate, { account });
          return Boolean(line && (await addWithSecurity(line)));
        },
      };
    }
  }

  if (previous === value) {
    return;
  }

  if (securityFallback) {
    try {
      if (!useSecurityFirst && (await access.read()) !== previous) {
        throw new KeychainReplacementError('unconfirmed');
      }
      if (!(await access.remove())) {
        throw new KeychainReplacementError('unconfirmed');
      }
      if (!(await access.write(value))) {
        const current = await access.read();
        if (current !== null && current !== value) {
          throw new KeychainReplacementError('unconfirmed');
        }
      }
      if ((await access.read()) === value) {
        return;
      }
    } catch (error) {
      if (error instanceof KeychainReplacementError) {
        throw error;
      }
    }
    const recovered = await restore(access, previous, value).catch(() => false);
    if (!recovered) {
      throw new KeychainReplacementError('unconfirmed');
    }
    if (previous !== null) {
      throw new KeychainReplacementError('restored');
    }
    throw new Error('macOS Keychain write failed');
  }

  const line = securityAddLine(value, { account });
  try {
    if (previous !== null) {
      if ((await access.read()) !== previous) {
        throw new KeychainReplacementError('unconfirmed');
      }
      if (!(await access.remove())) {
        throw new KeychainReplacementError('unconfirmed');
      }
    }
    if (!line || !(await addWithSecurity(line))) {
      // A timed-out command may have committed before it was terminated.
      const current = await access.read();
      if (current !== null && current !== value) {
        throw new KeychainReplacementError('unconfirmed');
      }
    }
    if ((await access.read()) === value) {
      return;
    }
  } catch (error) {
    if (error instanceof KeychainReplacementError) {
      throw error;
    }
    // Native exceptions may contain sensitive data. Only expose the verified recovery state.
  }
  const recovered = await restore(access, previous, value).catch(() => false);
  if (!recovered) {
    throw new KeychainReplacementError('unconfirmed');
  }
  if (previous !== null) {
    throw new KeychainReplacementError('restored');
  }
  throw new Error('macOS Keychain write failed');
}
