import { MacKeychainProbe } from '@/shared/security/mac-keychain-probe';
import { KeychainReplacementError, replaceMacOSKeychain } from './macosKeychainReplace';
import type { MacOSKeychainAccount } from '@/shared/security/mac-keychain-query';

const probes = new Map<MacOSKeychainAccount, MacKeychainProbe>();

function getProbe(account: MacOSKeychainAccount): MacKeychainProbe {
  let probe = probes.get(account);
  if (!probe) {
    probe = new MacKeychainProbe(account);
    probes.set(account, probe);
  }
  return probe;
}

export function invalidateMacOSKeychainRead(account: MacOSKeychainAccount = 'antigravity'): void {
  getProbe(account).invalidate();
}

let writing = false;

export async function setMacOSKeychain(
  value: string,
  account: MacOSKeychainAccount = 'antigravity',
): Promise<void> {
  if (writing) {
    throw new KeychainReplacementError('unchanged');
  }
  writing = true;
  invalidateMacOSKeychainRead(account);
  try {
    await replaceMacOSKeychain(value, account);
  } finally {
    writing = false;
    invalidateMacOSKeychainRead(account);
  }
}

export function readMacOSKeychain(
  fresh = false,
  account: MacOSKeychainAccount = 'antigravity',
): Promise<string | null> {
  if (fresh) {
    getProbe(account).invalidate();
  }
  return writing ? Promise.resolve(null) : getProbe(account).read();
}
