import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPeriodicUpdateScheduler,
  createUpdateNotificationBuffer,
} from '@/modules/app-shell/update/periodicUpdateScheduler';
import type { ManualUpdateInfo } from '@/modules/app-shell/update/types';

function makeUpdate(overrides: Partial<ManualUpdateInfo> = {}): ManualUpdateInfo {
  return {
    version: '1.2.0',
    tagName: 'v1.2.0',
    releaseName: 'v1.2.0',
    releaseUrl: 'https://github.com/GMIOS25/AntigravityManager/releases/tag/v1.2.0',
    platform: 'win32',
    source: 'electron-updater',
    state: 'downloading',
    ...overrides,
  };
}

describe('update notification buffer', () => {
  it('retains forced downloaded updates when buffered while the window is hidden', () => {
    let visible = true;
    const sent: ManualUpdateInfo[] = [];
    const buffer = createUpdateNotificationBuffer({
      canDeliver: () => visible,
      send: (update) => sent.push(update),
    });

    buffer.emit(makeUpdate({ state: 'downloading' }));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.state).toBe('downloading');

    visible = false;
    buffer.emit(makeUpdate({ state: 'downloaded', downloadPercent: 100 }), { force: true });
    expect(sent).toHaveLength(1);

    visible = true;
    buffer.flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ version: '1.2.0', state: 'downloaded', downloadPercent: 100 });
  });

  it('deduplicates repeated non-forced notifications for the same version', () => {
    const sent: ManualUpdateInfo[] = [];
    const buffer = createUpdateNotificationBuffer({
      canDeliver: () => true,
      send: (update) => sent.push(update),
    });

    buffer.emit(makeUpdate({ source: 'manual', state: undefined }));
    buffer.emit(makeUpdate({ source: 'manual', state: undefined }));
    expect(sent).toHaveLength(1);
  });
});

describe('periodic update scheduler', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces concurrent checks and runs on the configured interval until stopped', async () => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<void>();
    const runCheck = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(undefined);
    let ready = false;

    const scheduler = createPeriodicUpdateScheduler({
      intervalMs: 60_000,
      isReadyToInstall: () => ready,
      runCheck,
    });

    scheduler.start();
    const first = scheduler.runNow();
    const second = scheduler.runNow();
    expect(runCheck).toHaveBeenCalledTimes(1);

    pending.resolve();
    await Promise.all([first, second]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(runCheck).toHaveBeenCalledTimes(2);

    ready = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runCheck).toHaveBeenCalledTimes(2);

    ready = false;
    scheduler.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runCheck).toHaveBeenCalledTimes(2);
  });

  it('rejects non-positive intervals', () => {
    expect(() =>
      createPeriodicUpdateScheduler({
        intervalMs: 0,
        isReadyToInstall: () => false,
        runCheck: async () => undefined,
      }),
    ).toThrow(RangeError);
  });
});
