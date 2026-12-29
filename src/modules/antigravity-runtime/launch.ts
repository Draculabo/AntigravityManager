import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'path';
import {
  resolveAntigravityAppTarget,
  type AntigravityAppTarget,
} from '@/shared/platform/antigravityAppTarget';
import { logger } from '@/shared/logging/logger';
import { AppError } from '@/shared/errors/appError';
import {
  prepareLaunchContext,
  assertContextProcesses,
  filterContextProcesses,
} from './launchContext';
import { observeProcesses } from '@/modules/antigravity-runtime/processObserver';
import { runProcessOperation } from './operation';
import { processError } from './processErrors';
import type { LaunchContext, RuntimeProcess } from './types';
import { usesWindowsRuntime } from './runtimePlatform';
import { startAgyCli } from './agyCliLaunch';

function insideMount(value: string, mount: string): boolean {
  return value === mount || value.startsWith(`${mount}/`);
}

function filterTargetProcesses(
  context: LaunchContext,
  processes: readonly RuntimeProcess[],
): readonly RuntimeProcess[] {
  if (typeof filterContextProcesses === 'function') {
    return filterContextProcesses(context, processes);
  }
  return processes;
}

export function launchEnvironment(
  source: NodeJS.ProcessEnv = process.env,
  extraEnv?: LaunchContext['env'],
): NodeJS.ProcessEnv {
  const env = { ...source };
  if (process.platform === 'win32' && extraEnv) {
    const overridden = new Set(Object.keys(extraEnv).map((key) => key.toUpperCase()));
    for (const key of Object.keys(env)) {
      if (overridden.has(key.toUpperCase())) {
        delete env[key];
      }
    }
  }
  for (const [key, value] of Object.entries(extraEnv ?? {})) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  const mount = source.APPDIR;
  if (!mount || !/^\/tmp\/\.mount_[^/]+/.test(mount)) {
    return env;
  }
  for (const key of [
    'PATH',
    'LD_LIBRARY_PATH',
    'LD_PRELOAD',
    'PYTHONPATH',
    'XDG_DATA_DIRS',
    'GTK_PATH',
    'GIO_EXTRA_MODULES',
    'QT_PLUGIN_PATH',
  ]) {
    if (env[key]) {
      const separator = key === 'LD_PRELOAD' ? /[ :]/ : /:/;
      const values = env[key].split(separator).filter((value) => !insideMount(value, mount));
      if (values.length) {
        env[key] = values.join(':');
      } else {
        delete env[key];
      }
    }
  }
  delete env.APPDIR;
  delete env.APPIMAGE;
  if (env.ARGV0 === source.APPIMAGE || (env.ARGV0 && insideMount(env.ARGV0, mount))) {
    delete env.ARGV0;
  }
  return env;
}

async function dispatchLaunch(context: LaunchContext): Promise<void> {
  if (context.target === 'ide') {
    const profile = context.pathOptions.userDataDir ?? context.defaultUserDataDir;
    const directory =
      process.platform === 'darwin' && (context.env?.HOME || profile === context.defaultUserDataDir)
        ? path.join(context.env?.HOME || homedir(), 'Library', 'Logs', 'Antigravity IDE')
        : path.join(profile, 'logs');
    try {
      await mkdir(directory, { recursive: true });
    } catch {
      logger.warn('Could not prepare the IDE log directory. Continuing with client startup.');
    }
  }
  let executable = context.executablePath;
  let args = [...context.args];
  if (
    context.extensionsDir &&
    !args.some((arg) => arg === '--extensions-dir' || arg.startsWith('--extensions-dir='))
  ) {
    args.push(`--extensions-dir=${context.extensionsDir}`);
  }
  if (process.platform === 'darwin') {
    const bundle = /^(.*?\.app)(?:\/|$)/i.exec(executable)?.[1];
    if (bundle) {
      executable = 'open';
      args = ['-n', bundle, ...(args.length ? ['--args', ...args] : [])];
    }
  } else if (process.platform === 'linux' && !usesWindowsRuntime(context.target, executable)) {
    const gpu = process.env.ANTIGRAVITY_MANAGER_ENABLE_LINUX_GPU?.trim().toLowerCase();
    if (gpu !== '1' && gpu !== 'true') {
      for (const flag of ['--disable-gpu', '--disable-gpu-compositing']) {
        if (!args.includes(flag)) {
          args.push(flag);
        }
      }
    }
    const isIsolatedProfile =
      (Boolean(context.pathOptions.userDataDir) &&
        context.pathOptions.userDataDir !== context.defaultUserDataDir) ||
      Boolean(context.env?.HOME);
    if (isIsolatedProfile && !args.includes('--password-store=basic')) {
      args.push('--password-store=basic');
    }
  }
  // WSL interop executes the mounted .exe directly; argv never passes through cmd.exe.
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, {
      detached: true,
      stdio: 'ignore',
      // SW_HIDE can suppress a GUI application's first window on Windows.
      windowsHide: process.platform !== 'win32',
      ...(process.platform === 'win32' ? { cwd: path.win32.dirname(executable) } : {}),
      env: launchEnvironment(process.env, context.env),
    });
    child.once('error', () => reject(processError('launch-failed')));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/** One dispatch only; a short-lived launcher cannot confirm startup. Returns confirmed PID. */
export async function startFromContext(context: LaunchContext): Promise<{ pid: number }> {
  logger.info(`Starting Antigravity target: ${context.target}`);
  try {
    await dispatchLaunch(context);
  } catch {
    throw processError('launch-failed');
  }
  // Cold Windows/WSL and macOS snapshots can each consume several seconds. Leave room for
  // two observations without relaxing stable identity or dispatching another launch.
  const slowStartup =
    process.platform === 'darwin' || usesWindowsRuntime(context.target, context.executablePath);
  const deadline = Date.now() + (slowStartup ? 15000 : 6000);
  let candidates = new Map<number, { startTime: RuntimeProcess['startTime']; since: number }>();
  while (Date.now() < deadline) {
    try {
      // Startup can tolerate a slow snapshot within its operation deadline. Repeated
      // status-sized probe timeouts otherwise prevent a stable client being confirmed.
      const rawProcesses = await observeProcesses(
        context.target,
        deadline - Date.now(),
        context.executablePath,
      );
      const processes = filterTargetProcesses(context, rawProcesses);
      assertContextProcesses(context, processes);
      const now = Date.now();
      if (now >= deadline) {
        break;
      }
      const current = new Map<number, { startTime: RuntimeProcess['startTime']; since: number }>();
      for (const item of processes) {
        const previous = candidates.get(item.pid);
        current.set(item.pid, {
          startTime: item.startTime,
          since: previous && previous.startTime === item.startTime ? previous.since : now,
        });
      }
      candidates = current;
      // Update handoffs and single-instance launchers can exit just after the first snapshot.
      const confirmed = [...candidates.entries()].find(([_pid, item]) => now - item.since >= 1000);
      if (confirmed) {
        const pid = confirmed[0];
        logger.info(`Antigravity startup confirmed: ${context.target} (pid: ${pid})`);
        return { pid };
      }
    } catch (error) {
      candidates.clear();
      // A failed probe is inconclusive. The single startup deadline still applies.
      logger.warn('Antigravity startup observation inconclusive', {
        target: context.target,
        reason: error instanceof AppError ? error.messageKey : 'unavailable',
      });
    }
    const remaining = deadline - Date.now();
    if (remaining > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(200, remaining)));
    }
  }
  throw processError('startup-unconfirmed');
}

export async function startAntigravity(target?: AntigravityAppTarget | null): Promise<void> {
  const resolved = resolveAntigravityAppTarget(target);
  if (resolved === 'agy') {
    await startAgyCli();
    return;
  }
  return runProcessOperation(resolved, 'starting', async () => {
    const context = await prepareLaunchContext(resolved);
    if (context.processes.length) {
      return;
    }
    await startFromContext(context);
  });
}
