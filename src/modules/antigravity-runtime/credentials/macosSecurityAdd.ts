import { execFile } from 'node:child_process';

// Interactive security commands must fit on one line including the terminating newline.
export function securityAddLine(value: string): string | null {
  if (!/^go-keyring-base64:[A-Za-z0-9+/]+=*$/u.test(value)) {
    return null;
  }
  const line = `add-generic-password -s gemini -a antigravity -w ${value} -A\n`;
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
