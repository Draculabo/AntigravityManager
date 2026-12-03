import type { ManualUpdateInfo } from './types';

export const DEFAULT_UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

export interface UpdateNotificationBufferOptions {
  canDeliver: () => boolean;
  send: (update: ManualUpdateInfo) => void;
}

export interface UpdateNotificationBuffer {
  emit: (update: ManualUpdateInfo, options?: { force?: boolean }) => void;
  flush: () => void;
}

/**
 * Buffer update notifications while the desktop window is hidden or minimized to tray.
 * Retains forced state transitions (such as `downloaded`) so restoring the window delivers
 * the latest state even when an earlier state for that version was already shown.
 */
export function createUpdateNotificationBuffer({
  canDeliver,
  send,
}: UpdateNotificationBufferOptions): UpdateNotificationBuffer {
  const notifiedVersions = new Set<string>();
  let pendingUpdate: ManualUpdateInfo | null = null;
  let pendingForce = false;

  const emit = (update: ManualUpdateInfo, options?: { force?: boolean }): void => {
    const force = options?.force === true;
    if (!force && notifiedVersions.has(update.version)) {
      return;
    }

    if (!canDeliver()) {
      pendingForce = force || (pendingUpdate?.version === update.version && pendingForce);
      pendingUpdate = update;
      return;
    }

    pendingUpdate = null;
    pendingForce = false;
    send(update);
    notifiedVersions.add(update.version);
  };

  const flush = (): void => {
    if (!pendingUpdate || !canDeliver()) {
      return;
    }

    const update = pendingUpdate;
    const force = pendingForce;
    pendingUpdate = null;
    pendingForce = false;
    emit(update, { force });
  };

  return { emit, flush };
}

export interface PeriodicUpdateSchedulerOptions {
  intervalMs?: number;
  isReadyToInstall: () => boolean;
  runCheck: () => Promise<unknown>;
}

export interface PeriodicUpdateScheduler {
  runNow: () => Promise<void>;
  start: () => void;
  stop: () => void;
}

/**
 * Deduplicate startup and periodic background update checks while avoiding redundant network
 * polling after an update package has already been downloaded and verified.
 */
export function createPeriodicUpdateScheduler({
  intervalMs = DEFAULT_UPDATE_CHECK_INTERVAL_MS,
  isReadyToInstall,
  runCheck,
}: PeriodicUpdateSchedulerOptions): PeriodicUpdateScheduler {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError('Update check interval must be a positive number');
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight: Promise<void> | null = null;
  let stopped = false;

  const runNow = (): Promise<void> => {
    if (stopped || isReadyToInstall()) {
      return Promise.resolve();
    }

    if (inFlight) {
      return inFlight;
    }

    inFlight = (async () => {
      try {
        await runCheck();
      } catch {
        // Checkers log and surface their own errors.
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  };

  const start = (): void => {
    if (stopped || timer !== null) {
      return;
    }

    timer = setInterval(() => {
      runNow();
    }, intervalMs);
    timer.unref?.();
  };

  const stop = (): void => {
    stopped = true;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  return { runNow, start, stop };
}
