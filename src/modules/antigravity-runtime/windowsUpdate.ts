import { readNativeProcessSnapshot } from '@/shared/platform/nativeProcessQuery';
import { isAntigravityWindowsInstaller } from '@/shared/platform/antigravityProcessIdentity';
import { processError } from './processErrors';
import type { GuiTarget } from './types';
import type { ProcessInfo } from '@draculabo/sysinfo-process-enhanced';

/** A normal client close can start its updater; do not reopen files being replaced. */
export async function assertNoWindowsUpdate(target: GuiTarget, timeout = 1000): Promise<void> {
  if (process.platform !== 'win32') {
    return;
  }
  let processes: ProcessInfo[];
  try {
    processes = await readNativeProcessSnapshot(timeout);
  } catch {
    throw processError('probe-failed');
  }
  assertNoWindowsUpdateInSnapshot(target, processes);
}

export function assertNoWindowsUpdateInSnapshot(
  target: GuiTarget,
  processes: readonly Pick<ProcessInfo, 'name'>[],
): void {
  if (processes.some((item) => isAntigravityWindowsInstaller(item.name, target))) {
    throw processError('update-in-progress');
  }
}
