import { execFile } from 'node:child_process';
import path from 'node:path';
import type { MacOSKeychainAccount } from '@/shared/security/mac-keychain-query';

function helperPath(): string {
  const root = process.defaultApp
    ? path.join(process.cwd(), 'dist', '.runtime', `darwin-${process.arch}`, 'standalone')
    : process.versions.electron
      ? path.join(process.resourcesPath, 'standalone')
      : path.dirname(path.dirname(process.execPath));
  return path.join(root, 'mac-keychain-write');
}

export function writeMacOSKeychainNative(
  account: MacOSKeychainAccount,
  value: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    const child = execFile(
      helperPath(),
      [account],
      { timeout: 5000, killSignal: 'SIGKILL' },
      (error, _stdout, stderr) => resolve(!error && !stderr.trim()),
    );
    if (!child.stdin) {
      child.kill();
      resolve(false);
      return;
    }
    child.stdin.on('error', () => resolve(false));
    child.stdin.end(value);
  });
}

export function deleteMacOSKeychainNative(account: MacOSKeychainAccount): Promise<boolean> {
  return new Promise((resolve) => {
    const child = execFile(
      helperPath(),
      ['--delete', account],
      { timeout: 5000, killSignal: 'SIGKILL' },
      (error, _stdout, stderr) => resolve(!error && !stderr.trim()),
    );
    child.on('error', () => resolve(false));
  });
}
