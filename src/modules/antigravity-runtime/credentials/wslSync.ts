import fs from 'node:fs';
import path from 'node:path';
import { groupBy } from 'lodash-es';
import { getAgentDir } from '@/shared/platform/paths';
import { writeFileAtomic } from '@/shared/persistence/atomic-json-file';
import { logger } from '@/shared/logging/logger';
import type { AntigravityAppTarget } from '@/shared/platform/antigravityAppTarget';
import { WslTargetsSchema } from '../wsl-targets';
import {
  type WslDestination,
  type WslRunner,
  splitWslTarget,
  wslHelperArgs,
  runWsl,
  runningWslDistros,
} from './wsl-command';
import { buildAntigravityCredentialPayload } from './antigravityCredentialPayload';
import {
  buildGoogleOAuthPayload,
  type GoogleOAuthCredentialInput,
} from './googleOAuthCredentialStore';

function settingsFile() {
  return path.join(getAgentDir(), 'wsl-account-targets.json');
}
export function readWslTargets(): string[] {
  if (process.platform !== 'win32' || !fs.existsSync(settingsFile())) {
    return [];
  }
  return WslTargetsSchema.parse(JSON.parse(fs.readFileSync(settingsFile(), 'utf8')));
}
export async function saveWslTargets(input: string[]) {
  if (process.platform !== 'win32') {
    throw new Error('WSL requires Windows');
  }
  const targets = WslTargetsSchema.parse(input);
  await writeFileAtomic(settingsFile(), JSON.stringify(targets));
  return targets;
}

async function syncDistribution(
  entries: WslDestination[],
  target: AntigravityAppTarget,
  payload: string,
  run: WslRunner,
) {
  const writes = await Promise.all(
    entries.map((entry) => run(wslHelperArgs(entry, { target, action: 'write' }), payload)),
  );
  if (writes.some(({ result }) => result === 'recovery-failed')) {
    return 'recovery-failed';
  }
  if (writes.some(({ result }) => result !== 'ok')) {
    return 'write-failed';
  }
  const reloads = await Promise.all(
    entries.map((entry) => run(wslHelperArgs(entry, { target, action: 'reload' }), undefined)),
  );
  return reloads.every(({ result }) => result === 'ok') ? 'ok' : 'reload-failed';
}

export async function syncRunningWslTargets(
  targets: string[],
  target: AntigravityAppTarget,
  input: GoogleOAuthCredentialInput,
  run: WslRunner = runWsl,
) {
  const selected = WslTargetsSchema.parse(targets);
  if (!selected.length) {
    return [];
  }
  const running = await runningWslDistros(run);
  const token = buildAntigravityCredentialPayload(input);
  const payload = JSON.stringify(
    target === 'agy'
      ? { token }
      : { token, email: input.email, oauth: buildGoogleOAuthPayload(input) },
  );
  const groups = groupBy(selected.map(splitWslTarget), (entry) => entry.distribution.toLowerCase());
  return Promise.all(
    Object.entries(groups).map(([distro, entries]) =>
      running.has(distro)
        ? syncDistribution(entries, target, payload, run)
        : ('not-running' as const),
    ),
  );
}

// Windows has already committed. A failed replica must never undo that switch.
export async function syncWslAfterSwitch(
  target: AntigravityAppTarget,
  input: GoogleOAuthCredentialInput,
) {
  if (process.platform !== 'win32') {
    return;
  }
  try {
    const results = await syncRunningWslTargets(readWslTargets(), target, input);
    if (results.some((result) => result !== 'ok')) {
      logger.warn('WSL account synchronization incomplete', { results });
    }
  } catch {
    logger.warn('WSL account synchronization unavailable after local switch');
  }
}
