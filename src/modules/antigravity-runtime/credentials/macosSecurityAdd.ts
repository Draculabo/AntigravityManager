import { execFile } from 'node:child_process';
import type { MacOSKeychainAccount } from '@/shared/security/mac-keychain-query';

// Interactive security commands must fit on one line including the terminating newline.
export function securityAddLine(
  value: string,
  options: { update?: boolean; account?: MacOSKeychainAccount } = {},
): string | null {
  if (!/^go-keyring-base64:[A-Za-z0-9+/]+=*$/u.test(value)) {
    return null;
  }
  const account = options.account ?? 'antigravity';
  // Recreate the item so the permissive ACL from -A replaces any stale
  // application-specific ACL left by a previous keychain owner.
  const line = `add-generic-password -s gemini -a ${account} -w ${value} -A\n`;
  return Buffer.byteLength(line) <= 3900 ? line : null;
}

export function addWithSecurity(line: string): Promise<boolean> {
  return new Promise((resolve) => {
    let inputFailed = false;
    const child = execFile(
      '/usr/bin/security',
      ['-i'],
      { timeout: 5000, killSignal: 'SIGKILL' },
      (error, _stdout, stderr) => resolve(!error && !inputFailed && !stderr.trim()),
    );
    if (!child.stdin) {
      child.kill();
      return;
    }
    child.stdin.on('error', () => {
      inputFailed = true;
    });
    child.stdin.end(line);
  });
}

export function deleteWithSecurity(
  account: MacOSKeychainAccount = 'antigravity',
): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/security',
      ['delete-generic-password', '-s', 'gemini', '-a', account],
      { timeout: 5000, killSignal: 'SIGKILL' },
      (error) => resolve(!error || error.code === 44),
    );
  });
}
