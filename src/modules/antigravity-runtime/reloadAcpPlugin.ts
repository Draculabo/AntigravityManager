import path from 'node:path';
import { readNativeProcessSnapshot } from '@/shared/platform/nativeProcessQuery';
import { hasErrorCode } from '@/shared/errors/error-guards';
import { openWindowsSwitchProcessHandles } from './windowsSwitchProcessHandles';

type ProcessRow = Awaited<ReturnType<typeof readNativeProcessSnapshot>>[number];
const acpPlatforms = new Set(['windows', 'linux', 'darwin']);
const acpArchitectures = new Set(['x64', 'arm64']);

function isAcpCli(row: ProcessRow): boolean {
  if (row.cmd[1] !== 'acp') {
    return false;
  }
  const name = path
    .basename(row.exe || row.name)
    .toLowerCase()
    .replace(/\.exe$/u, '');
  if (name === 'agy') {
    return true;
  }
  const parts = name.split('_');
  return (
    parts.length === 3 &&
    parts[0] === 'cli' &&
    acpPlatforms.has(parts[1]) &&
    acpArchitectures.has(parts[2])
  );
}

function belongsToProfile(row: ProcessRow, directory: string) {
  if (!row.exe || !path.isAbsolute(row.exe)) {
    return false;
  }
  if (row.pid <= 1 || row.pid === process.pid || row.startTime <= 0n) {
    return false;
  }
  const name = process.platform === 'win32' ? 'agy_acp_server.exe' : 'agy_acp_server';
  if (path.basename(row.exe).toLowerCase() !== name) {
    return false;
  }
  const relative = path.relative(directory, row.exe);
  return (
    path.isAbsolute(directory) &&
    !path.isAbsolute(relative) &&
    !relative.startsWith('..' + path.sep)
  );
}

let pendingDiscovery: ReturnType<typeof readNativeProcessSnapshot> | undefined;

/** A CLI subcommand identifies shared authentication, never permission to stop a process. */
export async function hasOnlySharedAcp(directory: string): Promise<boolean> {
  pendingDiscovery ??= readNativeProcessSnapshot(3000).finally(() => {
    pendingDiscovery = undefined;
  });
  const rows = await pendingDiscovery;
  return rows.some(isAcpCli) && !rows.some((row) => belongsToProfile(row, directory));
}

/** Stop only the matching server. The IDE owns its replacement and all child processes. */
export async function reloadAcpPlugin(directory: string): Promise<boolean> {
  const snapshot = await readNativeProcessSnapshot();
  const candidates: ProcessRow[] = [];
  let unknown = false;
  for (const row of snapshot) {
    if (belongsToProfile(row, directory)) {
      candidates.push(row);
    } else if (
      path
        .basename(row.exe || row.name)
        .toLowerCase()
        .replace(/\.exe$/u, '') === 'agy_acp_server'
    ) {
      unknown = true;
    }
  }
  if (!candidates.length) {
    return !unknown;
  }
  const windows =
    process.platform === 'win32' ? await openWindowsSwitchProcessHandles() : undefined;
  try {
    for (const row of candidates) {
      const current = await readNativeProcessSnapshot();
      const match = current.some(
        (item) =>
          item.pid === row.pid &&
          item.startTime === row.startTime &&
          item.exe === row.exe &&
          belongsToProfile(item, directory),
      );
      if (!match) {
        unknown = true;
        continue;
      }
      if (windows) {
        const handle = windows.pin(row.pid, row.startTime, row.exe);
        if (!handle) {
          unknown = true;
          continue;
        }
        try {
          handle.terminate();
        } finally {
          handle.close();
        }
      } else {
        try {
          process.kill(row.pid, 'SIGTERM');
        } catch (error) {
          if (!hasErrorCode(error, 'ESRCH')) {
            throw error;
          }
        }
      }
    }
    return !unknown;
  } finally {
    windows?.close();
  }
}
