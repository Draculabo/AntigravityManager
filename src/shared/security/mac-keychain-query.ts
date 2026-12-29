import { execFile } from 'node:child_process';
import path from 'node:path';

export type MacOSKeychainAccount = 'antigravity' | 'antigravity-acp' | 'antigravity-unified';

export const denied = Symbol('denied');

export function queryMacKeychain(
  account: MacOSKeychainAccount,
): Promise<string | null | typeof denied> {
  const root = process.defaultApp
    ? path.join(process.cwd(), 'dist', '.runtime', 'darwin-' + process.arch, 'standalone')
    : process.versions.electron
      ? path.join(process.resourcesPath, 'standalone')
      : path.dirname(path.dirname(process.execPath));
  return new Promise((resolve, reject) => {
    execFile(
      path.join(root, 'mac-keychain-read'),
      [account],
      { timeout: 5000, killSignal: 'SIGKILL' },
      (error, stdout) => {
        if (!error) {
          resolve(stdout.replace(/\r?\n$/, ''));
        } else if (error.code === 44) {
          resolve(null);
        } else if (error.killed || typeof error.code === 'number') {
          resolve(denied);
        } else {
          reject(new Error('macOS Keychain read failed'));
        }
      },
    );
  });
}
