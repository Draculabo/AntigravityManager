import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { getAgentDir } from '@/shared/platform/paths';
import { writeFileAtomic } from '@/shared/persistence/atomic-json-file';
import type { CredentialStoreTokenInput } from '@/shared/auth/credentialStoreToken';
import { WslAcpTargetSchema } from '../wsl-targets';
import { buildAntigravityCredentialPayload } from './antigravityCredentialPayload';
import { runWsl, runningWslDistros, spawnWsl, splitWslTarget, wslHelperArgs } from './wsl-command';

function settings() {
  return path.join(getAgentDir(), 'wsl-acp-target.json');
}

export function readWslAcpTarget(): string | null {
  if (process.platform !== 'win32' || !fs.existsSync(settings())) {
    return null;
  }
  return WslAcpTargetSchema.parse(JSON.parse(fs.readFileSync(settings(), 'utf8')));
}

export async function saveWslAcpTarget(value: string | null) {
  if (process.platform !== 'win32') {
    throw new Error('WSL requires Windows');
  }
  const target = WslAcpTargetSchema.parse(value);
  await writeFileAtomic(settings(), JSON.stringify(target));
  return target;
}

async function command(target: string, action: 'probe' | 'write') {
  const entry = splitWslTarget(WslAcpTargetSchema.unwrap().parse(target));
  if (
    !(await runningWslDistros()).has(entry.distribution.toLowerCase()) ||
    readWslAcpTarget() !== target
  ) {
    throw new Error('WSL ACP target unavailable');
  }
  return wslHelperArgs(entry, { target: 'acp', action });
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export async function matchWslAcp(
  target: string,
  accounts: readonly { id: string; provider: string; token: { refresh_token: string } }[],
) {
  const { result, output } = await runWsl(await command(target, 'probe'));
  const identity = output.toString('utf8').trim();
  if (
    result !== 'ok' ||
    !/^(?:empty|[a-f0-9]{64})$/.test(identity) ||
    readWslAcpTarget() !== target
  ) {
    throw new Error('WSL ACP login unavailable');
  }
  const matches = accounts.filter(
    (a) =>
      a.provider === 'google' &&
      a.token.refresh_token &&
      digest(a.token.refresh_token) === identity,
  );
  return matches.length === 1 ? matches[0].id : '';
}

export async function switchWslAcp(
  target: string,
  token: CredentialStoreTokenInput,
  finalize: () => void,
  expected?: string,
) {
  const input = JSON.stringify({
    token: buildAntigravityCredentialPayload(token),
    expected: expected === undefined ? undefined : digest(expected),
  });
  const args = await command(target, 'write');
  const child = spawnWsl(args, 30000);
  let committed = false;
  let failure: unknown;
  const closed = new Promise<number | null>((resolve) => {
    child.on('error', (err) => {
      failure = err;
    });
    child.stdin.on('error', (err) => {
      failure = err;
    });
    child.once('close', resolve);
  });
  const lines = createInterface({ input: child.stdout });
  lines.once('line', (line) => {
    try {
      if (line !== 'verified' || failure || readWslAcpTarget() !== target) {
        throw new Error('WSL ACP verification failed');
      }
      finalize();
      committed = true;
    } catch (error) {
      failure = error;
    }
    child.stdin.end(committed ? 'commit\n' : 'abort\n');
  });
  child.stdin.write(input + '\n');
  const code = await closed;
  lines.close();
  const commitUnconfirmed = committed && (code !== 0 || failure);
  if (code === 6 || code === null || commitUnconfirmed) {
    throw new AggregateError(failure ? [failure] : [], 'WSL ACP state could not be confirmed');
  }
  if (!committed) {
    throw failure ?? new Error('WSL ACP switch failed');
  }
}
