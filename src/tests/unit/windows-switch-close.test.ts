import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stopWindowsClientForSwitch } from '@/modules/antigravity-runtime/stopWindowsClientForSwitch';
import { switchContext } from '../support/runtime-switch-fixture';
import { processError } from '@/modules/antigravity-runtime/processErrors';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  observe: vi.fn(),
  assert: vi.fn(),
  close: vi.fn(),
  exec: vi.fn(),
  bridge: vi.fn(),
  pin: vi.fn(),
  parents: vi.fn(),
  terminate: vi.fn(),
  release: vi.fn(),
}));
vi.mock('@/shared/platform/nativeProcessQuery', () => ({
  readNativeProcessSnapshot: async (timeout: number) => {
    snapshotRows = await mocks.read(timeout);
    return snapshotRows;
  },
}));
vi.mock('@/modules/antigravity-runtime/launchContext', async (original) => ({
  ...(await original<typeof import('@/modules/antigravity-runtime/launchContext')>()),
  assertContextProcesses: mocks.assert,
}));
vi.mock('@/modules/antigravity-runtime/processObserver', () => ({
  observeProcesses: mocks.observe,
  getProcessProbeTimeout: () => 100,
  toWslPath: (v: string) => v.replace(/^C:/, '/mnt/c').replaceAll('\\', '/'),
}));
vi.mock('@/modules/antigravity-runtime/windowsNormalClose', () => ({
  requestWindowsProcessClose: mocks.close,
}));
vi.mock('@/modules/antigravity-runtime/windowsInterop', () => ({
  readWslWindowsProcesses: mocks.bridge,
}));
vi.mock('@/modules/antigravity-runtime/windowsSwitchProcessHandles', () => ({
  openWindowsSwitchProcessHandles: async () => ({
    pin: mocks.pin,
    parents: mocks.parents,
    close: mocks.release,
  }),
}));
vi.mock('node:child_process', () => ({ execFile: mocks.exec, default: { execFile: mocks.exec } }));
vi.mock('@/shared/logging/logger', () => ({ logger: { warn: vi.fn() } }));

const main = { pid: 421, parentPid: 1, exe: 'C:\\Apps\\Antigravity.exe', startTime: 10n };
const child = { pid: 422, parentPid: 421, exe: 'C:\\Apps\\language_server.exe', startTime: 11n };
const root = { pid: main.pid, executablePath: main.exe, startTime: main.startTime, args: [] };
const context = { ...switchContext, executablePath: main.exe, processes: [root] };
const platform = process.platform;
let rows: (typeof main)[];
let snapshotRows: (typeof main)[];
let commands: string[][];
let forced: number[];
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' });
  vi.stubEnv('SystemRoot', 'C:\\Windows');
  rows = [main, child];
  commands = [];
  forced = [];
  mocks.read.mockImplementation(async () => rows);
  mocks.observe.mockImplementation(async () =>
    rows
      .filter((r) => r.exe === main.exe)
      .map((r) => ({ pid: r.pid, executablePath: r.exe, startTime: r.startTime, args: [] })),
  );
  mocks.close.mockResolvedValue(undefined);
  mocks.parents.mockImplementation(() => ({
    byPid: new Map(snapshotRows.map((row) => [row.pid, row.parentPid])),
    observedAt: 1000n,
  }));
  mocks.pin.mockImplementation((pid: number, startTime: bigint) => {
    const hasExited = () => !rows.some((row) => row.pid === pid && row.startTime === startTime);
    return {
      creationTime: startTime,
      hasExited,
      terminate: () => {
        if (!hasExited()) {
          mocks.terminate(pid);
        }
      },
      close: () => {},
    };
  });
  mocks.terminate.mockImplementation((pid: number) => {
    forced.push(pid);
    rows = rows.filter((row) => row.pid !== pid);
  });
  mocks.exec.mockImplementation((_file, args: string[], _options, callback) => {
    commands.push(args);
    rows = [];
    callback(null);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  Object.defineProperty(process, 'platform', { configurable: true, value: platform });
});

it('allows a refused save prompt to reach forced cleanup and confirms tree exit', async () => {
  const result = expect(stopWindowsClientForSwitch(context, [root], 500)).resolves.toBeUndefined();
  await vi.advanceTimersByTimeAsync(500);
  await result;
  expect(forced).toEqual([421, 422]);
  expect(mocks.close).toHaveBeenCalledExactlyOnceWith(421);
  expect(vi.getTimerCount()).toBe(0);
});

it('forces a verified windowless client without waiting for a window', async () => {
  mocks.close.mockRejectedValue(processError('no-closable-window'));
  await stopWindowsClientForSwitch(context, [root], 500);
  expect(forced).toEqual([421, 422]);
});

it('confirms only the captured profile exits while another workspace stays alive', async () => {
  const peer = { ...main, pid: 431, startTime: 30n };
  rows = [main, child, peer];
  mocks.close.mockRejectedValue(processError('no-closable-window'));
  mocks.observe.mockImplementation(async () =>
    rows
      .filter((row) => row.exe === main.exe)
      .map((row) => ({
        pid: row.pid,
        executablePath: row.exe,
        startTime: row.startTime,
        args: row.pid === peer.pid ? ['--user-data-dir=C:\\workspace-peer'] : [],
      })),
  );
  await stopWindowsClientForSwitch(context, [root], 500);
  expect({ forced, survivors: rows }).toEqual({
    forced: [421, 422],
    survivors: [peer],
  });
});

it('does not force an accepting client whose complete tree exits normally', async () => {
  mocks.close.mockImplementation(async () => {
    rows = [];
  });
  await stopWindowsClientForSwitch(context, [root], 500);
  expect(commands).toEqual([]);
});

it('closes the verified client while leaving a process with a stale parent PID running', async () => {
  const unrelated = {
    pid: 423,
    parentPid: main.pid,
    exe: 'C:\\Apps\\background.exe',
    startTime: 9n,
  };
  rows = [main, child, unrelated];
  mocks.close.mockImplementation(async () => {
    rows = [unrelated];
  });

  await stopWindowsClientForSwitch(context, [root], 500);

  expect(mocks.close).toHaveBeenCalledExactlyOnceWith(main.pid);
  expect(commands).toEqual([]);
  expect(rows).toEqual([unrelated]);
});

it.each(['exited', 'surviving', 'unreadable'] as const)(
  'takes a fresh snapshot after an expired normal-close probe (%s)',
  async (state) => {
    mocks.read.mockResolvedValueOnce([main, child]).mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 500);
      throw new Error('Native snapshot timed out');
    });
    mocks.close.mockImplementation(async () => {
      if (state === 'exited') {
        rows = [];
      }
      if (state === 'unreadable') {
        mocks.read.mockResolvedValue([{ ...child, exe: undefined }]);
      }
    });
    const pending = stopWindowsClientForSwitch(context, [root], 500).then(
      () => ({ exited: true }),
      (error: unknown) => ({ exited: false, error }),
    );
    if (state === 'unreadable') {
      await vi.advanceTimersByTimeAsync(15000);
      expect(await pending).toMatchObject({
        exited: false,
        error: { messageKey: 'process-runtime.probe-failed' },
      });
    } else {
      expect(await pending).toEqual({ exited: true });
    }
    expect(forced).toEqual(state === 'surviving' ? [421, 422] : []);
  },
);

it('normally closes a verified root while a descendant path is unreadable', async () => {
  mocks.read.mockResolvedValueOnce([main, { ...child, exe: undefined }]);
  mocks.close.mockImplementation(async () => {
    rows = [];
  });
  const pending = stopWindowsClientForSwitch(context, [root], 500).then(
    () => ({ ok: true }),
    (error: unknown) => ({ ok: false, error }),
  );
  await vi.advanceTimersByTimeAsync(100);
  expect(await pending).toEqual({ ok: true });
  expect(mocks.read).toHaveBeenCalledTimes(2);
  expect(mocks.close).toHaveBeenCalledExactlyOnceWith(421);
  expect(commands).toEqual([]);
});

it('does not force a replacement root appearing after normal close', async () => {
  mocks.read
    .mockResolvedValueOnce([main, { ...child, exe: undefined }])
    .mockImplementationOnce(async () => {
      rows = [{ ...main, startTime: 20n }];
      return rows;
    });
  const pending = expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.exit-unconfirmed',
  });
  await vi.advanceTimersByTimeAsync(100);
  await pending;
  expect(mocks.close).toHaveBeenCalledExactlyOnceWith(421);
  expect(commands).toEqual([]);
});

it.each([{ exe: undefined }, { startTime: undefined }])(
  'does not interpret a captured orphan with unreadable metadata as exited (%j)',
  async (missing) => {
    mocks.close.mockImplementation(async () => {
      rows = [{ ...child, parentPid: 1 }];
    });
    mocks.read
      .mockResolvedValueOnce([main, child])
      .mockResolvedValueOnce([{ ...child, parentPid: 1, ...missing }])
      .mockImplementationOnce(async () => {
        rows = [];
        return [];
      });
    const pending = stopWindowsClientForSwitch(context, [root], 500);
    await vi.advanceTimersByTimeAsync(100);
    await pending;
    expect(mocks.read).toHaveBeenCalledTimes(3);
    expect(commands).toEqual([]);
  },
);

it.each([undefined, 0n])('aborts when a descendant creation time is %s', async (startTime) => {
  mocks.read.mockResolvedValue([main, { ...child, startTime }]);
  const pending = expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.probe-failed',
  });
  await vi.advanceTimersByTimeAsync(500);
  await pending;
  expect(mocks.close).not.toHaveBeenCalled();
  expect(commands).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it('retains an unreadable descendant after normal close orphans it', async () => {
  mocks.read.mockResolvedValue([main, { ...child, exe: undefined }]);
  mocks.close.mockImplementation(async () => {
    mocks.read.mockResolvedValue([{ ...child, parentPid: 1, exe: undefined }]);
  });
  const pending = expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.probe-failed',
  });
  await vi.advanceTimersByTimeAsync(500);
  await pending;
  expect(mocks.close).toHaveBeenCalledExactlyOnceWith(421);
  expect(commands).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it('cleans up an initially unreadable orphan after its captured identity becomes readable', async () => {
  mocks.read.mockResolvedValueOnce([main, { ...child, exe: undefined }]);
  mocks.close.mockImplementation(async () => {
    rows = [{ ...child, parentPid: 1 }];
  });
  const pending = expect(stopWindowsClientForSwitch(context, [root], 500)).resolves.toBeUndefined();
  await vi.advanceTimersByTimeAsync(500);
  await pending;
  expect(forced).toEqual([422]);
});

it('tracks readable descendants in other branches while one path is unreadable', async () => {
  const service = { ...child, pid: 423, startTime: 12n };
  mocks.read.mockResolvedValueOnce([main, { ...child, exe: undefined }, service]);
  mocks.close.mockImplementation(async () => {
    rows = [{ ...service, parentPid: 1 }];
  });
  const pending = expect(stopWindowsClientForSwitch(context, [root], 500)).resolves.toBeUndefined();
  await vi.advanceTimersByTimeAsync(500);
  await pending;
  expect(forced).toEqual([423]);
});

it('rejects an installer revealed when an unreadable orphan resolves', async () => {
  mocks.read.mockResolvedValueOnce([main, { ...child, exe: undefined }]);
  mocks.close.mockImplementation(async () => {
    rows = [{ ...child, parentPid: 1, exe: 'C:\\Updates\\Antigravity-x64.exe' }];
  });
  await expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.update-in-progress',
  });
  expect(commands).toEqual([]);
});

it('does not force a PID reused after an initially unreadable descendant exits', async () => {
  mocks.read.mockResolvedValueOnce([main, { ...child, exe: undefined }]);
  mocks.close.mockImplementation(async () => {
    rows = [{ ...child, parentPid: 1, startTime: 20n }];
  });
  await stopWindowsClientForSwitch(context, [root], 500);
  expect(commands).toEqual([]);
});

it.each([false, true])(
  'classifies native query failure and preserves its cause (expired=%s)',
  async (expired) => {
    const cause = new Error('Process query deadline exceeded');
    mocks.read.mockImplementationOnce(async () => {
      if (expired) {
        vi.setSystemTime(Date.now() + 500);
      }
      throw cause;
    });
    await expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
      messageKey: `process-runtime.${expired ? 'exit-unconfirmed' : 'probe-failed'}`,
      cause,
    });
    expect(mocks.close).not.toHaveBeenCalled();
    expect(commands).toEqual([]);
  },
);

it('cleans up a captured service reparented after the main window exits', async () => {
  mocks.close.mockImplementation(async () => {
    rows = [{ ...child, parentPid: 1 }];
  });
  const result = expect(stopWindowsClientForSwitch(context, [root], 500)).resolves.toBeUndefined();
  await vi.advanceTimersByTimeAsync(500);
  await result;
  expect(forced).toEqual([422]);
});

it('forces a surviving orphan before departed descendants exhaust the cleanup budget', async () => {
  const departed = Array.from({ length: 20 }, (_, index) => ({
    ...child,
    pid: 500 + index,
    startTime: BigInt(20 + index),
  }));
  const survivor = { ...child, pid: 900, startTime: 100n };
  const graceDeadline = Date.now() + 5000;
  rows = [main, ...departed, survivor];
  mocks.read.mockImplementation(async () => {
    if (Date.now() >= graceDeadline) {
      vi.setSystemTime(Date.now() + 1000);
    }
    return rows;
  });
  mocks.close.mockImplementation(async () => {
    rows = [{ ...survivor, parentPid: 1 }];
  });

  const result = stopWindowsClientForSwitch(context, [root], 5000).then(
    () => ({ ok: true }),
    (error: unknown) => ({ ok: false, error }),
  );
  await vi.runAllTimersAsync();
  expect(await result).toEqual({ ok: true });

  expect(forced).toEqual([900]);
  expect(rows).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it('uses the forced-close snapshot for the first command and confirms exit within the budget', async () => {
  const forceStart = Date.now() + 500;
  mocks.read.mockImplementation(async () => {
    if (Date.now() >= forceStart) {
      vi.setSystemTime(Date.now() + 4000);
    }
    return rows;
  });
  const observe = mocks.observe.getMockImplementation();
  mocks.observe.mockImplementation(async () => {
    if (Date.now() >= forceStart) {
      vi.setSystemTime(Date.now() + 3000);
    }
    return observe?.();
  });
  const pending = stopWindowsClientForSwitch(context, [root], 500).then(
    () => ({ exited: true }),
    (error: unknown) => ({ exited: false, error }),
  );
  await vi.advanceTimersByTimeAsync(500);
  expect(await pending).toEqual({ exited: true });
  expect(forced).toEqual([421, 422]);
});

it.each([false, true])(
  'only verifies exit after a successful forced close exceeds its readback deadline (survivor=%s)',
  async (survives) => {
    rows = [main];
    mocks.close.mockRejectedValue(processError('no-closable-window'));
    mocks.terminate.mockImplementation((pid: number) => {
      forced.push(pid);
      rows = survives ? [child] : [];
      mocks.read.mockImplementationOnce(async () => {
        vi.setSystemTime(Date.now() + 15000);
        throw new Error('Native snapshot timed out while the process was exiting');
      });
    });
    const stopping = stopWindowsClientForSwitch(context, [root], 500);
    if (survives) {
      await expect(stopping).rejects.toMatchObject({
        messageKey: 'process-runtime.exit-unconfirmed',
      });
    } else {
      await expect(stopping).resolves.toBeUndefined();
    }
    expect(forced).toEqual([421]);
  },
);

it('does not kill a new main instance after the graceful deadline', async () => {
  mocks.close.mockImplementation(async () => {
    rows = [{ ...main, startTime: 20n }];
  });
  await expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.exit-unconfirmed',
  });
  expect(commands).toEqual([]);
});

it('does not force after an inconclusive process query', async () => {
  mocks.read.mockResolvedValueOnce(rows).mockRejectedValueOnce(processError('probe-failed'));
  await expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.probe-failed',
  });
  expect(commands).toEqual([]);
});

it('does not authorize force with a snapshot completed after its deadline', async () => {
  mocks.close.mockRejectedValue(processError('no-closable-window'));
  mocks.read.mockResolvedValueOnce(rows).mockImplementationOnce(async () => {
    vi.setSystemTime(Date.now() + 15000);
    return rows;
  });
  await expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.exit-unconfirmed',
  });
  expect(commands).toEqual([]);
});

it('preserves an installation or profile conflict instead of forcing', async () => {
  mocks.close.mockRejectedValue(processError('no-closable-window'));
  mocks.assert.mockImplementation(() => {
    throw processError('directory-conflict');
  });
  await expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.directory-conflict',
  });
  expect(commands).toEqual([]);
});

it('does not force a client tree after an update installer appears during normal close', async () => {
  rows = [main];
  mocks.close.mockImplementation(async () => {
    rows = [main, { ...child, exe: 'C:\\Updates\\Antigravity-x64.exe' }];
  });
  const pending = stopWindowsClientForSwitch(context, [root], 500).then(
    () => ({ ok: true }),
    (error: unknown) => ({ ok: false, error }),
  );
  await vi.advanceTimersByTimeAsync(500);
  expect(await pending).toMatchObject({
    ok: false,
    error: { messageKey: 'process-runtime.update-in-progress' },
  });
  expect(commands).toEqual([]);
});

it('fails when forced termination is denied and the captured process survives', async () => {
  mocks.close.mockRejectedValue(processError('no-closable-window'));
  mocks.terminate.mockImplementation(() => {
    throw processError('close-failed');
  });
  await expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.close-failed',
  });
  expect(mocks.terminate).toHaveBeenCalledExactlyOnceWith(421);
  expect(commands).toEqual([]);
  expect(mocks.release).toHaveBeenCalledOnce();
});

it('does not send termination to a reused descendant PID after the force snapshot', async () => {
  const unrelated = { ...child, parentPid: 1, exe: 'C:\\Other\\app.exe', startTime: 29n };
  mocks.close.mockImplementation(async () => {
    mocks.observe.mockImplementationOnce(async () => {
      rows = [main, unrelated];
      return [root];
    });
    throw processError('no-closable-window');
  });
  await stopWindowsClientForSwitch(context, [root], 500);
  expect(forced).toEqual([421]);
  expect(rows).toEqual([unrelated]);
  expect(commands).toEqual([]);
});

it('does not close a pinned root whose profile cannot be revalidated', async () => {
  mocks.observe.mockResolvedValue([]);
  await expect(stopWindowsClientForSwitch(context, [root], 500)).rejects.toMatchObject({
    messageKey: 'process-runtime.exit-unconfirmed',
  });
  expect(mocks.close).not.toHaveBeenCalled();
  expect(forced).toEqual([]);
  expect(mocks.release).toHaveBeenCalledOnce();
});

it('excludes a stale edge even when the native snapshot rounded both times to the same second', async () => {
  const unrelated = { ...child, pid: 423, startTime: main.startTime };
  const pin = mocks.pin.getMockImplementation()!;
  mocks.pin.mockImplementation((pid: number, time: bigint) => ({
    ...pin(pid, time),
    creationTime: pid === unrelated.pid ? 90n : time * 10n,
  }));
  rows = [main, child, unrelated];
  mocks.close.mockRejectedValue(processError('no-closable-window'));
  await stopWindowsClientForSwitch(context, [root], 500);
  expect(forced).toEqual([421, 422]);
  expect(rows).toEqual([unrelated]);
});

it('requires captured start-time evidence before controlling the tree', async () => {
  await expect(
    stopWindowsClientForSwitch(context, [{ ...root, startTime: undefined }], 500),
  ).rejects.toMatchObject({ messageKey: 'process-runtime.exit-unconfirmed' });
  expect(mocks.close).not.toHaveBeenCalled();
  expect(commands).toEqual([]);
});

it('uses the Windows bridge identity and absolute taskkill path from WSL', async () => {
  Object.defineProperty(process, 'platform', { configurable: true, value: 'linux' });
  const wslRoot = { ...root, executablePath: '/mnt/c/Apps/Antigravity.exe' };
  const wslContext = { ...context, executablePath: wslRoot.executablePath, processes: [wslRoot] };
  mocks.bridge.mockImplementation(async () =>
    rows.map((r) => ({
      pid: r.pid,
      ppid: r.parentPid,
      name: 'Antigravity.exe',
      executablePath: r.exe,
      commandLine: r.exe,
      startTime: r.startTime,
    })),
  );
  mocks.observe.mockImplementation(async () =>
    rows.filter((r) => r.pid === main.pid).map(() => wslRoot),
  );
  mocks.exec.mockImplementation((file, args: string[], _options, callback) => {
    expect(file).toBe('/mnt/c/Windows/System32/taskkill.exe');
    commands.push(args);
    if (args.includes('/F')) {
      rows = [];
    }
    callback(null);
  });
  const result = expect(
    stopWindowsClientForSwitch(wslContext, [wslRoot], 500),
  ).resolves.toBeUndefined();
  await vi.advanceTimersByTimeAsync(500);
  await result;
  expect(commands).toEqual([
    ['/PID', '421'],
    ['/F', '/T', '/PID', '421'],
  ]);
  expect(mocks.close).not.toHaveBeenCalled();
});
