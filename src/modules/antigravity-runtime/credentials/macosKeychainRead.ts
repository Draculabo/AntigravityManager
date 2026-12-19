import { MacKeychainProbe } from '@/shared/security/mac-keychain-probe';
import { KeychainReplacementError, replaceMacOSKeychain } from './macosKeychainReplace';

const probe = new MacKeychainProbe('antigravity');

export function invalidateMacOSKeychainRead(): void {
  probe.invalidate();
}

let writing = false;

export async function setMacOSKeychain(value: string): Promise<void> {
  if (writing) {
    throw new KeychainReplacementError('unchanged');
  }
  writing = true;
  invalidateMacOSKeychainRead();
  try {
    await replaceMacOSKeychain(value);
  } finally {
    writing = false;
    invalidateMacOSKeychainRead();
  }
}

export function readMacOSKeychain(fresh = false): Promise<string | null> {
  if (fresh) {
    probe.invalidate();
  }
  return writing ? Promise.resolve(null) : probe.read();
}
