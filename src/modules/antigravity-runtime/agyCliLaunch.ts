import { spawn } from 'node:child_process';
import path from 'node:path';
import { ConfigManager } from '@/modules/config/ipc/manager';
import { detectAgyCliExecutablePath } from './binary-patch/agyCliPathDetection';
import { processError } from './processErrors';

export function resolveAgyCliExecutablePath(): string {
  const config = ConfigManager.getCachedConfig() ?? ConfigManager.loadConfig();
  const executablePath = detectAgyCliExecutablePath({
    configuredPath: config.antigravity_cli_executable,
  });
  if (!executablePath) {
    throw processError('missing-executable');
  }
  return executablePath;
}

/** Starts the configured CLI as a detached process without routing through GUI launch discovery. */
export async function startAgyCli(): Promise<void> {
  const executablePath = resolveAgyCliExecutablePath();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executablePath, [], {
      cwd: path.dirname(executablePath),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', () => reject(processError('launch-failed')));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}
