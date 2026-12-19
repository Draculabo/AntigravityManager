import { execFile } from 'node:child_process';
import { access, readdir } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { basename, dirname, extname, join, posix, win32 } from 'node:path';
import { promisify } from 'node:util';
import { compact, uniq } from 'lodash-es';
import { probeVersion } from '../agent-tools/version-probe';

const execFileAsync = promisify(execFile);
const VERSION_TIMEOUT_MS = 5_000;
const MAX_OUTPUT_BYTES = 64 * 1024;

export interface OpenCodeInstallationStatus {
  installed: boolean;
  version: string | null;
}

export type OpenCodeInstallationDetector = () => Promise<OpenCodeInstallationStatus>;

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function extractOpenCodeVersion(output: string): string {
  const trimmed = output.trim();
  if (!trimmed) {
    return 'unknown';
  }

  for (const part of trimmed.split(/\s+/)) {
    const candidate = part.includes('/') ? part.slice(part.indexOf('/') + 1) : part;
    if (/^\d[\d.]*\.\d+$/.test(candidate)) {
      return candidate;
    }
  }

  const fallback = trimmed.match(/\d[\d.]*/)?.[0] ?? '';
  return fallback.includes('.') ? fallback : 'unknown';
}

async function scanChildDirectories(
  directory: string,
  relativeExecutablePaths: readonly string[][],
): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) =>
        relativeExecutablePaths.map((segments) => join(directory, entry.name, ...segments)),
      );
  } catch {
    return [];
  }
}

async function getFallbackCandidates(
  homeDirectory: string,
  currentPlatform: NodeJS.Platform,
): Promise<string[]> {
  if (currentPlatform === 'win32') {
    const nvmDirectories = uniq(compact([process.env.NVM_HOME, join(homeDirectory, '.nvm')]));
    const nvmCandidates = (
      await Promise.all(
        nvmDirectories.map((directory) =>
          scanChildDirectories(directory, [['opencode.cmd'], ['opencode.exe']]),
        ),
      )
    ).flat();
    return compact([
      process.env.APPDATA ? join(process.env.APPDATA, 'npm', 'opencode.cmd') : null,
      process.env.APPDATA ? join(process.env.APPDATA, 'npm', 'opencode.exe') : null,
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'pnpm', 'opencode.cmd') : null,
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'pnpm', 'opencode.exe') : null,
      process.env.LOCALAPPDATA
        ? join(process.env.LOCALAPPDATA, 'Yarn', 'bin', 'opencode.cmd')
        : null,
      ...nvmCandidates,
    ]);
  }

  const nvmCandidates = await scanChildDirectories(
    join(homeDirectory, '.nvm', 'versions', 'node'),
    [['bin', 'opencode']],
  );
  const fnmDirectories = [
    join(homeDirectory, '.fnm', 'node-versions'),
    join(homeDirectory, 'Library', 'Application Support', 'fnm', 'node-versions'),
  ];
  const fnmCandidates = (
    await Promise.all(
      fnmDirectories.map((directory) =>
        scanChildDirectories(directory, [['installation', 'bin', 'opencode']]),
      ),
    )
  ).flat();
  return [
    join(homeDirectory, '.local', 'bin', 'opencode'),
    join(homeDirectory, '.npm-global', 'bin', 'opencode'),
    join(homeDirectory, '.volta', 'bin', 'opencode'),
    join(homeDirectory, 'bin', 'opencode'),
    '/opt/homebrew/bin/opencode',
    '/usr/local/bin/opencode',
    '/usr/bin/opencode',
    ...nvmCandidates,
    ...fnmCandidates,
  ];
}

export async function findInPath(
  executable: string,
  currentPlatform: NodeJS.Platform,
  pathValue: string | undefined = process.env.PATH,
) {
  if (pathValue === undefined) {
    return null;
  }

  const separator = currentPlatform === 'win32' ? ';' : ':';
  const extensions = currentPlatform === 'win32' ? ['exe', 'cmd', 'bat'] : [null];
  for (const directory of pathValue.split(separator)) {
    if (!(currentPlatform === 'win32' ? win32 : posix).isAbsolute(directory)) {
      continue;
    }
    for (const extension of extensions) {
      const fileName = extension ? `${executable}.${extension}` : executable;
      const fullPath = join(directory, fileName);
      if (await pathExists(fullPath)) {
        return fullPath;
      }
    }
  }

  return null;
}

async function runVersionCommand(
  executablePath: string,
  currentPlatform: NodeJS.Platform,
): Promise<string | null> {
  try {
    const isWindowsScript =
      currentPlatform === 'win32' &&
      ['.bat', '.cmd'].includes(extname(executablePath).toLowerCase());
    const command = isWindowsScript ? (process.env.ComSpec ?? 'cmd.exe') : executablePath;
    // cmd expands percent variables even inside quotes. Never reinterpret a PATH entry.
    if (isWindowsScript && /[%"\r\n]/.test(executablePath)) {
      return null;
    }
    const args = isWindowsScript
      ? ['/d', '/v:off', '/s', '/c', `""${executablePath}" --version"`]
      : ['--version'];
    return await probeVersion(executablePath, async () => {
      const { stdout, stderr } = await execFileAsync(command, args, {
        windowsVerbatimArguments: isWindowsScript,
        encoding: 'utf8',
        maxBuffer: MAX_OUTPUT_BYTES,
        timeout: VERSION_TIMEOUT_MS,
        windowsHide: true,
      });
      return extractOpenCodeVersion(stdout.trim() ? stdout : stderr);
    });
  } catch {
    return null;
  }
}

export async function detectAgentToolInstallation(
  executable: 'claude' | 'codex' | 'opencode',
): Promise<OpenCodeInstallationStatus> {
  const currentPlatform = platform();
  const pathCandidate = await findInPath(executable, currentPlatform);
  const candidates = pathCandidate
    ? [pathCandidate]
    : uniq([
        ...(await getFallbackCandidates(homedir(), currentPlatform)).map((candidate) =>
          join(dirname(candidate), basename(candidate).replace(/^opencode/, executable)),
        ),
        join(
          homedir(),
          '.local',
          'bin',
          currentPlatform === 'win32' ? `${executable}.exe` : executable,
        ),
      ]);

  const existingCandidates = (
    await Promise.all(
      candidates.map(async (candidate) => ((await pathExists(candidate)) ? candidate : null)),
    )
  ).filter((candidate): candidate is string => candidate !== null);

  for (const candidate of existingCandidates) {
    const version = await runVersionCommand(candidate, currentPlatform);
    if (version) {
      return { installed: true, version };
    }
  }

  return { installed: false, version: null };
}

export async function detectOpenCodeInstallation(): Promise<OpenCodeInstallationStatus> {
  return detectAgentToolInstallation('opencode');
}
