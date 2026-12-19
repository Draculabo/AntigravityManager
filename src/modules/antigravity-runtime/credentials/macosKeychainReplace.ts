import { addWithSecurity, securityAddLine } from './macosSecurityAdd';

const SERVICE = 'gemini';
const ACCOUNT = 'antigravity';
type Keychain = Pick<typeof import('keytar'), 'getPassword' | 'setPassword' | 'deletePassword'>;

export class KeychainReplacementError extends Error {
  constructor(readonly outcome: 'unchanged' | 'restored' | 'unconfirmed') {
    super(`macOS Keychain write failed (${outcome})`);
  }
}

async function restore(store: Keychain, previous: string | null, attempted: string) {
  const current = await store.getPassword(SERVICE, ACCOUNT);
  if (current === previous) {
    return true;
  }
  if (current !== null && current !== attempted) {
    return false;
  }
  if (previous === null) {
    await store.deletePassword(SERVICE, ACCOUNT);
  } else {
    await store.setPassword(SERVICE, ACCOUNT, previous);
  }
  return (await store.getPassword(SERVICE, ACCOUNT)) === previous;
}

export async function replaceMacOSKeychain(value: string): Promise<void> {
  let store: Keychain;
  let previous: string | null;
  try {
    store = (await import('keytar')).default;
    previous = await store.getPassword(SERVICE, ACCOUNT);
    if (previous === value) {
      return;
    }
  } catch {
    throw new KeychainReplacementError('unchanged');
  }

  const line = securityAddLine(value);
  try {
    if (previous !== null) {
      if ((await store.getPassword(SERVICE, ACCOUNT)) !== previous) {
        throw new KeychainReplacementError('unconfirmed');
      }
      if (!(await store.deletePassword(SERVICE, ACCOUNT))) {
        throw new KeychainReplacementError('unconfirmed');
      }
    }
    if (!line || !(await addWithSecurity(line))) {
      // A timed-out command may have committed before it was terminated.
      const current = await store.getPassword(SERVICE, ACCOUNT);
      if (current === null) {
        await store.setPassword(SERVICE, ACCOUNT, value);
      } else if (current !== value) {
        throw new KeychainReplacementError('unconfirmed');
      }
    }
    if ((await store.getPassword(SERVICE, ACCOUNT)) === value) {
      return;
    }
  } catch (error) {
    if (error instanceof KeychainReplacementError) {
      throw error;
    }
    // Native exceptions may contain sensitive data. Only expose the verified recovery state.
  }
  const recovered = await restore(store, previous, value).catch(() => false);
  if (!recovered) {
    throw new KeychainReplacementError('unconfirmed');
  }
  if (previous !== null) {
    throw new KeychainReplacementError('restored');
  }
  throw new Error('macOS Keychain write failed');
}
