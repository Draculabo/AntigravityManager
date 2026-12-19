import { spawn } from 'node:child_process';
import path from 'node:path';
import type { AntigravityAppTarget } from '@/shared/platform/antigravityAppTarget';
import wslHelper from './wsl/credential_helper.py?raw';

type WslOperation =
  | { target: AntigravityAppTarget; action: 'write' | 'reload' }
  | { target: 'acp'; action: 'probe' | 'write' };

export interface WslDestination {
  distribution: string;
  user: string;
}

export function splitWslTarget(pair: string): WslDestination {
  const [distribution, user] = pair.split(':');
  return { distribution, user };
}

export function wslHelperArgs(
  { distribution, user }: WslDestination,
  { action, target }: WslOperation,
) {
  return [
    '--distribution',
    distribution,
    '--user',
    user,
    '--exec',
    '/usr/bin/python3',
    '-I',
    '-c',
    wslHelper,
    user,
    action,
    target,
  ];
}

export function spawnWsl(args: string[], timeout: number) {
  const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe');
  return spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout });
}

type Result = 'ok' | 'failed' | 'recovery-failed';
export type WslRunner = typeof runWsl;

function wslResult(code: number | null, failed: boolean): Result {
  if (code === 6) {
    return 'recovery-failed';
  }
  return code === 0 && !failed ? 'ok' : 'failed';
}

export function runWsl(
  args: string[],
  input?: string,
): Promise<{ result: Result; output: Buffer }> {
  return new Promise((resolve) => {
    const child = spawnWsl(args, 8000);
    let failed = false;
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => {
      if (!input && chunks.length < 16) {
        chunks.push(chunk);
      }
    });
    child.stdin.on('error', () => {
      failed = true;
    });
    child.on('error', () => {
      failed = true;
    });
    child.on('close', (code) => {
      resolve({
        result: wslResult(code, failed),
        output: Buffer.concat(chunks),
      });
    });
    child.stdin.end(input);
  });
}

export async function runningWslDistros(run: WslRunner = runWsl) {
  const listing = await run(['--list', '--running', '--quiet']);
  if (listing.result !== 'ok') {
    throw new Error('WSL listing failed');
  }
  return new Set(
    listing.output
      .toString(listing.output.includes(0) ? 'utf16le' : 'utf8')
      .replace(/^\uFEFF/, '')
      .toLowerCase()
      .split(/\r?\n/)
      .map((s) => s.trim()),
  );
}
