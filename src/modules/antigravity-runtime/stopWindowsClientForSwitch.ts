import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { readNativeProcessSnapshot } from '@/shared/platform/nativeProcessQuery';
import { logger } from '@/shared/logging/logger';
import { isAntigravityWindowsInstaller } from '@/shared/platform/antigravityProcessIdentity';
import { assertContextProcesses, filterContextProcesses } from './launchContext';
import { getProcessProbeTimeout, observeProcesses, toWslPath } from './processObserver';
import { AntigravityProcessError, processError } from './processErrors';
import type { LaunchContext, RuntimeProcess } from './types';
import { readWslWindowsProcesses } from './windowsInterop';
import { requestWindowsProcessClose } from './windowsNormalClose';
import {
  openWindowsSwitchProcessHandles,
  type WindowsSwitchProcessHandle,
} from './windowsSwitchProcessHandles';

const runFile = promisify(execFile);

interface TreeProcess {
  pid: number;
  parentPid?: number;
  executablePath?: string;
  startTime?: bigint;
}

class UnreadableTreeMetadata extends Error {
  constructor(
    readonly pid: number,
    readonly parentPid: number | undefined,
  ) {
    super('Client descendant metadata unavailable');
  }
}

const sameProcess = (left: TreeProcess, right: TreeProcess) =>
  left.pid === right.pid &&
  Boolean(left.startTime) &&
  left.startTime === right.startTime &&
  left.executablePath === right.executablePath;

/** Switch-only policy: normal close, then one identity-checked forced cleanup. */
export async function stopWindowsClientForSwitch(
  context: LaunchContext,
  roots: readonly RuntimeProcess[],
  timeout: number,
): Promise<void> {
  const deadline = Date.now() + timeout;
  const native = process.platform === 'win32' ? await openWindowsSwitchProcessHandles() : undefined;
  const handles = new Map<number, WindowsSwitchProcessHandle>();
  try {
    await stopWindowsSwitchTree(context, roots, deadline, native, handles);
  } finally {
    try {
      for (const handle of handles.values()) {
        handle.close();
      }
    } finally {
      native?.close();
    }
  }
}

async function stopWindowsSwitchTree(
  context: LaunchContext,
  roots: readonly RuntimeProcess[],
  deadline: number,
  native: Awaited<ReturnType<typeof openWindowsSwitchProcessHandles>> | undefined,
  handles: Map<number, WindowsSwitchProcessHandle>,
): Promise<void> {
  const tracked = new Map<number, TreeProcess>();
  const expiredSnapshot = (error: unknown) =>
    process.platform === 'win32' &&
    Date.now() >= deadline &&
    error instanceof AntigravityProcessError &&
    error.processDiagnostic.reason === 'exit-unconfirmed';
  const read = async (): Promise<TreeProcess[]> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw processError('exit-unconfirmed');
    }
    if (process.platform === 'win32') {
      let rows: Awaited<ReturnType<typeof readNativeProcessSnapshot>>;
      try {
        rows = await readNativeProcessSnapshot(remaining);
      } catch (error) {
        if (error instanceof AntigravityProcessError) {
          throw error;
        }
        throw processError(Date.now() >= deadline ? 'exit-unconfirmed' : 'probe-failed', error);
      }
      if (Date.now() >= deadline) {
        throw processError('exit-unconfirmed');
      }
      return rows.map((row) => ({
        pid: row.pid,
        parentPid: row.parentPid,
        executablePath: row.exe,
        startTime: row.startTime,
      }));
    }
    let rows: Awaited<ReturnType<typeof readWslWindowsProcesses>>;
    try {
      rows = await readWslWindowsProcesses(
        context.executablePath,
        AbortSignal.timeout(remaining),
        remaining,
        true,
      );
    } catch (error) {
      if (error instanceof AntigravityProcessError) {
        throw error;
      }
      throw processError(Date.now() >= deadline ? 'exit-unconfirmed' : 'probe-failed', error);
    }
    if (Date.now() >= deadline) {
      throw processError('exit-unconfirmed');
    }
    return rows.map((row) => ({
      pid: row.pid,
      parentPid: row.ppid,
      executablePath: row.executablePath ? toWslPath(row.executablePath) : undefined,
      startTime: row.startTime,
    }));
  };
  const assertRoots = async () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw processError('exit-unconfirmed');
    }
    const rawObserved = await observeProcesses(context.target, remaining, context.executablePath);
    if (Date.now() >= deadline) {
      throw processError('exit-unconfirmed');
    }
    assertContextProcesses(context, rawObserved);
    const observed = filterContextProcesses(context, rawObserved);
    if (observed.some((row) => !context.processes.some((captured) => sameProcess(captured, row)))) {
      throw processError('exit-unconfirmed');
    }
    return observed;
  };
  const initial = await read();
  for (const root of roots) {
    if (!context.processes.some((captured) => sameProcess(captured, root))) {
      throw processError('exit-unconfirmed');
    }
    const row = initial.find((item) => item.pid === root.pid);
    if (row) {
      if (!sameProcess(root, row)) {
        throw processError('exit-unconfirmed');
      }
      tracked.set(row.pid, row);
    }
  }
  const collect = (rows: TreeProcess[]) => {
    let nativeParents: ReturnType<NonNullable<typeof native>['parents']> | undefined;
    const current = new Map(
      rows.flatMap((row) => {
        const previous = tracked.get(row.pid);
        if (previous) {
          const pinned = handles.get(row.pid);
          if (pinned?.hasExited()) {
            return [];
          }
          if (!row.startTime) {
            throw new UnreadableTreeMetadata(row.pid, row.parentPid);
          }
          if (row.startTime !== previous.startTime) {
            return [];
          }
          if (
            previous.executablePath &&
            row.executablePath &&
            previous.executablePath !== row.executablePath
          ) {
            throw processError('exit-unconfirmed');
          }
          if (native && !pinned) {
            const handle = native.pin(row.pid, row.startTime, row.executablePath);
            if (!handle) {
              throw new UnreadableTreeMetadata(row.pid, row.parentPid);
            }
            handles.set(row.pid, handle);
          }
          if (row.executablePath) {
            if (isAntigravityWindowsInstaller(path.win32.basename(row.executablePath))) {
              throw processError('update-in-progress');
            }
            tracked.set(row.pid, row);
            return [[row.pid, row] as const];
          }
          return [[row.pid, row] as const];
        }
        return [];
      }),
    );
    let added: boolean;
    do {
      added = false;
      for (const row of rows) {
        const parent =
          row.parentPid === undefined
            ? undefined
            : (current.get(row.parentPid) ??
              (native && handles.has(row.parentPid) ? tracked.get(row.parentPid) : undefined));
        if (parent && !tracked.has(row.pid)) {
          if (!row.startTime || !parent.startTime) {
            throw new UnreadableTreeMetadata(row.pid, row.parentPid);
          }
          if (row.startTime < parent.startTime) {
            if (process.platform === 'win32') {
              continue;
            }
            throw processError('probe-failed');
          }
          if (native) {
            const parentHandle = handles.get(parent.pid);
            if (!parentHandle) {
              throw processError('probe-failed');
            }
            const handle = native.pin(row.pid, row.startTime, row.executablePath);
            if (!handle) {
              throw new UnreadableTreeMetadata(row.pid, row.parentPid);
            }
            let owned = false;
            try {
              nativeParents ??= native.parents();
              const parentPid = nativeParents.byPid.get(row.pid);
              if (parentPid === undefined || handle.creationTime > nativeParents.observedAt) {
                throw new UnreadableTreeMetadata(row.pid, row.parentPid);
              }
              if (parentPid !== parent.pid || handle.creationTime < parentHandle.creationTime) {
                continue;
              }
              if (row.pid === process.pid) {
                throw processError('probe-failed');
              }
              handles.set(row.pid, handle);
              owned = true;
            } finally {
              if (!owned) {
                handle.close();
              }
            }
          } else if (row.pid === process.pid) {
            throw processError('probe-failed');
          }
          if (
            row.executablePath &&
            isAntigravityWindowsInstaller(path.win32.basename(row.executablePath))
          ) {
            throw processError('update-in-progress');
          }
          tracked.set(row.pid, row);
          current.set(row.pid, row);
          added = true;
        }
      }
    } while (added);
    return [...current.values()];
  };
  const capture = async (
    rows?: TreeProcess[],
    allowUnreadablePaths = false,
  ): Promise<TreeProcess[]> => {
    let snapshot = rows ?? (await read());
    let warned = false;
    while (true) {
      try {
        const current = collect(snapshot);
        const unreadable = current.find((row) => !row.executablePath);
        if (unreadable && !allowUnreadablePaths) {
          throw new UnreadableTreeMetadata(unreadable.pid, unreadable.parentPid);
        }
        return current;
      } catch (error) {
        if (!(error instanceof UnreadableTreeMetadata)) {
          throw error;
        }
        if (!warned) {
          logger.warn('Client descendant metadata unavailable; waiting for a fresh snapshot', {
            pid: error.pid,
            parentPid: error.parentPid,
            reason: 'metadata-unavailable',
          });
          warned = true;
        }
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw processError('probe-failed');
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, remaining)));
      if (Date.now() >= deadline) {
        throw processError('probe-failed');
      }
      snapshot = await read();
    }
  };
  // A creation identity retains descendants across normal close, even if their path is pending.
  let current = await capture(initial, true);
  if (native && current.length) {
    const observed = await assertRoots();
    for (const root of roots) {
      if (
        handles.get(root.pid)?.hasExited() === false &&
        !observed.some((row) => sameProcess(root, row))
      ) {
        throw processError('exit-unconfirmed');
      }
    }
  }
  const taskkill = '/mnt/c/Windows/System32/taskkill.exe';
  let closeFailed = false;
  for (const root of roots) {
    if (!current.some((row) => sameProcess(root, row))) {
      continue;
    }
    try {
      if (native) {
        if (handles.get(root.pid)?.hasExited() !== false) {
          continue;
        }
        await requestWindowsProcessClose(root.pid);
      } else {
        await runFile(taskkill, ['/PID', String(root.pid)], {
          windowsHide: true,
          timeout: Math.max(1, deadline - Date.now()),
        });
      }
    } catch {
      closeFailed = true;
      logger.warn(
        'Client normal close failed; switch will verify the target before forced cleanup',
      );
    }
  }
  const probeBudget = getProcessProbeTimeout(context.target, context.executablePath);
  while (current.length && !closeFailed && Date.now() < deadline) {
    const remaining = deadline - Date.now();
    // Do not start a cold CIM query with only a fraction of its normal budget.
    // Force still requires a fresh, complete observation in its own phase.
    if (remaining <= probeBudget) {
      await new Promise((resolve) => setTimeout(resolve, remaining));
      break;
    }
    try {
      current = await capture();
    } catch (error) {
      if (!expiredSnapshot(error)) {
        throw error;
      }
      // The final grace-period snapshot can time out during teardown. Start the
      // verification phase with a fresh snapshot before deciding whether to force.
      break;
    }
    if (current.length) {
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now()))),
      );
    }
  }
  if (current.length) {
    // Force has its own bounded budget; an expired or failed probe never authorizes a kill.
    deadline = Date.now() + 15000;
    current = await capture();
    if (current.length) {
      logger.warn('Forcing the captured client tree to exit for account switching');
    }
    if (native && current.length) {
      const signaled = new Set<WindowsSwitchProcessHandle>();
      while (current.length) {
        await assertRoots();
        for (const row of current) {
          const handle = handles.get(row.pid);
          if (!handle) {
            throw processError('exit-unconfirmed');
          }
          if (!signaled.has(handle)) {
            handle.terminate();
            signaled.add(handle);
          }
        }
        try {
          current = await capture();
        } catch (error) {
          if (!expiredSnapshot(error) || !signaled.size) {
            throw error;
          }
          deadline = Date.now() + 10000;
          if ((await capture()).length) {
            throw processError('exit-unconfirmed');
          }
          break;
        }
        if (current.length) {
          await new Promise((resolve) =>
            setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now()))),
          );
        }
      }
    }
    for (const captured of [...tracked.values()]) {
      if (!current.some((row) => sameProcess(captured, row))) {
        continue;
      }
      await assertRoots();
      let terminationError: unknown;
      try {
        await runFile(taskkill, ['/F', '/T', '/PID', String(captured.pid)], {
          windowsHide: true,
          timeout: Math.max(1, deadline - Date.now()),
        });
      } catch (error) {
        terminationError = error;
      }
      current = await capture();
      if (terminationError !== undefined && current.some((row) => sameProcess(captured, row))) {
        throw terminationError instanceof AntigravityProcessError
          ? terminationError
          : processError('close-failed', terminationError);
      }
      if (!current.length) {
        break;
      }
    }
    while (current.length && Date.now() < deadline) {
      current = await capture();
      if (!current.length) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, deadline - Date.now())));
    }
    if (current.length) {
      throw processError('exit-unconfirmed');
    }
  }
  if ((await assertRoots()).length || [...handles.values()].some((handle) => !handle.hasExited())) {
    throw processError('exit-unconfirmed');
  }
}
