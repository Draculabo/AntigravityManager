import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  observeProcesses,
  parseProcessArguments,
} from '@/modules/antigravity-runtime/processObserver';
import { readWslWindowsProcesses } from '@/modules/antigravity-runtime/windowsInterop';
const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  native: vi.fn(),
  wsl: vi.fn(() => false),
  configured: vi.fn(),
}));
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, default: { ...actual, execFile: mocks.execFile }, execFile: mocks.execFile };
});
vi.mock('@/shared/platform/nativeProcessQuery', () => ({
  readNativeProcessSnapshot: mocks.native,
}));
vi.mock('@/shared/logging/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/shared/platform/paths', async (original) => ({
  ...(await original<typeof import('@/shared/platform/paths')>()),
  isWsl: mocks.wsl,
  isConfiguredTargetExecutableProcessCandidate: () => false,
  getConfiguredAntigravityExecutablePath: mocks.configured,
}));
const platform = process.platform;
const main = {
  pid: 42,
  parentPid: 1,
  name: 'Antigravity.exe',
  exe: 'C:\\Apps\\Antigravity.exe',
  cmd: ['C:\\Apps\\Antigravity.exe'],
  startTime: 1n,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.wsl.mockReturnValue(false);
  mocks.configured.mockReturnValue(null);
  mocks.native.mockResolvedValue([]);
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
});
describe('bounded process observation', () => {
  it('accepts the system idle row in complete WSL snapshots and preserves creation identity', async () => {
    mocks.execFile.mockImplementation((_file, _args, _options, callback) =>
      callback(
        null,
        JSON.stringify([
          {
            ProcessId: 0,
            Name: 'System Idle Process',
            ExecutablePath: null,
            CommandLine: null,
            StartTime: null,
          },
          {
            ProcessId: 42,
            ParentProcessId: 1,
            Name: main.name,
            ExecutablePath: main.exe,
            CommandLine: main.exe,
            StartTime: '638971234567890123',
          },
        ]),
      ),
    );
    expect(
      await readWslWindowsProcesses(main.exe, new AbortController().signal, 1000, true),
    ).toEqual([
      {
        pid: 42,
        ppid: 1,
        name: main.name,
        executablePath: main.exe,
        commandLine: main.exe,
        startTime: 638971234567890123n,
      },
    ]);
    expect(mocks.execFile.mock.calls[0][1].at(-1)).not.toContain('-Filter $filter');
  });
  it.each(['--standalone', '--subclient_type=ide', '--override_ide_name'])(
    'does not let a captured path admit an orphan engine (%s)',
    async (flag) => {
      mocks.configured.mockReturnValue(main.exe);
      mocks.native.mockResolvedValue([{ ...main, cmd: [main.exe, flag] }]);
      expect(await observeProcesses('classic', 1000, main.exe)).toEqual([]);
    },
  );
  it.each([
    '--folder=C:\\work\\--standalone',
    '--title=release --standalone',
    '--title=release --type=utility',
  ])('keeps role-like text in an ordinary argument value (%s)', async (value) => {
    mocks.native.mockResolvedValue([{ ...main, cmd: [main.exe, value] }]);
    expect(await observeProcesses('classic', 1000, main.exe)).toEqual([
      {
        pid: 42,
        executablePath: main.exe,
        args: [value],
        startTime: 1n,
      },
    ]);
  });
  it('keeps genuine competing installations visible to preflight conflict checks', async () => {
    const rival = {
      ...main,
      pid: 70,
      exe: 'D:\\Other\\Antigravity.exe',
      cmd: ['D:\\Other\\Antigravity.exe'],
    };
    mocks.native.mockResolvedValue([main, rival]);
    expect(await observeProcesses('classic', 1000, main.exe)).toEqual([
      { pid: 42, executablePath: main.exe, args: [], startTime: 1n },
      { pid: 70, executablePath: rival.exe, args: [], startTime: 1n },
    ]);
  });
  it('excludes an unrelated executable with a similar name from selection and close', async () => {
    const tool = {
      ...main,
      pid: 70,
      name: 'antigravity-fixture-gui.exe',
      exe: 'D:\\Helpers\\antigravity-fixture-gui.exe',
      cmd: ['D:\\Helpers\\antigravity-fixture-gui.exe'],
    };
    mocks.native.mockResolvedValue([main, tool]);
    expect(await observeProcesses('classic')).toEqual([
      { pid: 42, executablePath: main.exe, args: [], startTime: 1n },
    ]);
    mocks.native.mockResolvedValue([tool]);
    expect(await observeProcesses('classic', 1000, main.exe)).toEqual([]);
  });
  it('skips unreadable metadata for unrelated executables', async () => {
    mocks.native.mockResolvedValue([
      { ...main, pid: 70, name: 'antigravity-fixture-gui.exe', exe: undefined, cmd: [] },
    ]);
    expect(await observeProcesses('classic', 100)).toEqual([]);
  });
  it('does not treat a pending Windows update installer as a competing client', async () => {
    const installer =
      'C:\\Users\\Test\\AppData\\Local\\antigravity-updater\\pending\\Antigravity-x64.exe';
    mocks.native.mockResolvedValue([
      main,
      { ...main, pid: 70, name: 'Antigravity-x64.exe', exe: installer, cmd: [installer] },
    ]);
    expect(await observeProcesses('classic', 1000, main.exe)).toEqual([
      { pid: 42, executablePath: main.exe, args: [], startTime: 1n },
    ]);
  });
  it('confirms the client exited while its Windows update installer remains running', async () => {
    const installer =
      'C:\\Users\\Test\\AppData\\Local\\antigravity-updater\\pending\\Antigravity-x64.exe';
    mocks.native.mockResolvedValue([
      { ...main, pid: 70, name: 'Antigravity-x64.exe', exe: installer, cmd: [installer] },
    ]);
    expect(await observeProcesses('classic', 1000, main.exe)).toEqual([]);
  });
  it('does not wait for metadata from an exiting Windows update installer', async () => {
    mocks.native.mockResolvedValue([
      main,
      { ...main, pid: 70, name: 'Antigravity-x64.exe', exe: undefined, cmd: [] },
    ]);
    expect(await observeProcesses('classic')).toEqual([
      { pid: 42, executablePath: main.exe, args: [], startTime: 1n },
    ]);
    expect(mocks.native).toHaveBeenCalledTimes(1);
  });
  it('keeps the captured executable after configuration changes', async () => {
    mocks.configured.mockReturnValue('C:\\Other\\new.exe');
    mocks.native.mockResolvedValue([
      {
        ...main,
        name: 'selected.exe',
        exe: 'C:\\Apps\\selected.exe',
        cmd: ['C:\\Apps\\selected.exe'],
      },
    ]);
    expect(await observeProcesses('classic', 1000, 'C:\\Apps\\selected.exe')).toEqual([
      { pid: 42, executablePath: 'C:\\Apps\\selected.exe', args: [], startTime: 1n },
    ]);
  });
  it('does not mistake an editor displaying an Antigravity path for the app', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    mocks.native.mockResolvedValue([
      {
        ...main,
        name: 'nvim',
        exe: '/usr/bin/nvim',
        cmd: ['nvim', '/home/test/Antigravity/readme.md'],
      },
    ]);
    expect(await observeProcesses('classic')).toEqual([]);
  });
  it('queries the native Linux app in WSL', async () => {
    mocks.wsl.mockReturnValue(true);
    mocks.configured.mockReturnValue('/opt/Antigravity/antigravity');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    mocks.native.mockResolvedValue([
      {
        ...main,
        name: 'antigravity',
        exe: '/opt/Antigravity/antigravity',
        cmd: ['/opt/Antigravity/antigravity', '--user-data-dir', '/home/test/My Data'],
        cwd: '/home/test',
      },
    ]);
    expect(await observeProcesses('classic')).toEqual([
      {
        pid: 42,
        executablePath: '/opt/Antigravity/antigravity',
        args: ['--user-data-dir', '/home/test/My Data'],
        cwd: '/home/test',
        startTime: 1n,
      },
    ]);
    expect(mocks.execFile).not.toHaveBeenCalled();
  });
  it('preserves macOS argv boundaries for bundle paths and directories with spaces', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    const exe = '/Applications/Antigravity IDE.app/Contents/MacOS/Antigravity IDE';
    mocks.native.mockResolvedValue([
      {
        ...main,
        name: 'Antigravity IDE',
        exe,
        cmd: [exe, '--user-data-dir', '/Users/test/My Data', '--title=a"b', ''],
      },
    ]);
    expect(await observeProcesses('ide')).toEqual([
      {
        pid: 42,
        executablePath: exe,
        args: ['--user-data-dir', '/Users/test/My Data', '--title=a"b', ''],
        startTime: 1n,
      },
    ]);
  });
  it('preserves Windows arguments and excludes helpers, the manager and itself', async () => {
    const cmd = [main.exe, '--user-data-dir', 'C:\\Users\\测试\\My Data', '--title=a"b', ''];
    mocks.native.mockResolvedValue([
      { ...main, cmd },
      { ...main, pid: 43, cmd: [...cmd, '--type=renderer'] },
      { ...main, pid: 44, name: 'Antigravity Manager.exe' },
      { ...main, pid: process.pid },
    ]);
    expect(await observeProcesses('classic')).toEqual([
      { pid: 42, executablePath: main.exe, args: cmd.slice(1), startTime: 1n },
    ]);
    expect(mocks.execFile).not.toHaveBeenCalled();
  });
  it('does not classify Windows IDE language services as independent main processes', async () => {
    const ide = { ...main, name: 'Antigravity IDE.exe', exe: 'C:\\Apps\\Antigravity IDE.exe' };
    const root = { ...ide, cmd: [ide.exe] };
    mocks.native.mockResolvedValue([
      {
        ...root,
        pid: 10,
        parentPid: 43,
        cmd: [ide.exe, 'language-server.js', '--node-ipc', '--clientProcessId=42'],
      },
      {
        ...root,
        pid: 11,
        parentPid: 43,
        cmd: [ide.exe, 'language-server.js', '--stdio', '--clientProcessId', '42'],
      },
      { ...root, pid: 43, parentPid: 42, cmd: [ide.exe, '--type=utility'] },
      root,
    ]);
    expect(await observeProcesses('ide')).toEqual([
      { pid: 42, executablePath: ide.exe, args: [], startTime: 1n },
    ]);
  });
  it('does not confirm startup from an orphaned Windows IDE language service', async () => {
    const exe = 'C:\\Apps\\Antigravity IDE.exe';
    mocks.native.mockResolvedValue([
      {
        ...main,
        name: 'Antigravity IDE.exe',
        exe,
        parentPid: 9999,
        cmd: [exe, 'language-server.js', '--node-ipc', '--clientProcessId=42'],
      },
    ]);
    expect(await observeProcesses('ide')).toEqual([]);
  });
  it('does not confirm startup from an orphaned Windows IDE TypeScript server', async () => {
    const exe = 'C:\\Apps\\Antigravity IDE.exe';
    mocks.native.mockResolvedValue([
      {
        ...main,
        name: 'Antigravity IDE.exe',
        exe,
        parentPid: 9999,
        cmd: [exe, '--require', 'patch-tsserver.js', 'tsserver.js', '--useNodeIpc'],
      },
    ]);
    expect(await observeProcesses('ide')).toEqual([]);
  });
  it('returns only the Windows IDE root when a worker has no known helper arguments', async () => {
    const exe = 'C:\\Apps\\Antigravity IDE.exe';
    const root = { ...main, name: 'Antigravity IDE.exe', exe, cmd: [exe] };
    mocks.native.mockResolvedValue([
      { ...root, pid: 10, parentPid: 43, cmd: [exe, 'worker.js'] },
      { ...root, pid: 43, parentPid: 42, cmd: [exe, '--type=utility'] },
      root,
    ]);
    expect(await observeProcesses('ide')).toEqual([
      { pid: 42, executablePath: exe, args: [], startTime: 1n },
    ]);
  });
  it('preserves separate Windows IDE roots and explicit data-directory instances', async () => {
    const exe = 'C:\\Apps\\Antigravity IDE.exe';
    const root = { ...main, name: 'Antigravity IDE.exe', exe, cmd: [exe] };
    const separate = { ...root, pid: 70, parentPid: 1 };
    const profile = { ...root, pid: 71, parentPid: 42, cmd: [exe, '--user-data-dir=C:\\Other'] };
    mocks.native.mockResolvedValue([root, separate, profile]);
    expect(await observeProcesses('ide')).toEqual([
      { pid: 42, executablePath: exe, args: [], startTime: 1n },
      { pid: 70, executablePath: exe, args: [], startTime: 1n },
      { pid: 71, executablePath: exe, args: ['--user-data-dir=C:\\Other'], startTime: 1n },
    ]);
  });
  it('does not admit Linux forked helpers as primary clients when role arguments are absent', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    const exe = '/opt/ide/antigravity-ide';
    const root = {
      ...main,
      name: 'antigravity-ide',
      exe,
      cmd: [exe, '--user-data-dir=/profiles/B'],
    };
    mocks.native.mockResolvedValue([
      { ...root, pid: 43, parentPid: 42, startTime: 2n, cmd: ['/bin/sh', '-c', 'fixture'] },
      root,
    ]);
    expect(await observeProcesses('ide', 1000, exe)).toEqual([
      { pid: 42, executablePath: exe, args: ['--user-data-dir=/profiles/B'], startTime: 1n },
    ]);
  });

  it('preserves Linux explicit instances, unrelated roots and younger-parent conflicts', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    const exe = '/opt/ide/antigravity-ide';
    const root = { ...main, name: 'antigravity-ide', exe, cmd: [exe] };
    mocks.native.mockResolvedValue([
      root,
      { ...root, pid: 70, parentPid: 1 },
      { ...root, pid: 71, parentPid: 42, cmd: [exe, '--user-data-dir=/profiles/other'] },
      { ...root, pid: 72, parentPid: 73 },
      { ...root, pid: 73, parentPid: 1, startTime: 2n },
      {
        ...root,
        pid: 74,
        parentPid: 42,
        exe: '/other/antigravity-ide',
        cmd: ['/other/antigravity-ide'],
      },
    ]);
    expect((await observeProcesses('ide', 1000, exe)).map((row) => row.pid)).toEqual([
      42, 70, 71, 72, 73, 74,
    ]);
  });

  it('fails explicitly when the visible app metadata is unreadable', async () => {
    vi.useFakeTimers();
    mocks.native.mockResolvedValue([{ ...main, exe: undefined, cmd: [] }]);
    const failure = expect(observeProcesses('classic', 275)).rejects.toMatchObject({
      messageKey: 'process-runtime.probe-failed',
    });
    await vi.advanceTimersByTimeAsync(275);
    await failure;
    expect(vi.getTimerCount()).toBe(0);
  });
  it('requires a fresh readable snapshot after an exiting process loses metadata', async () => {
    vi.useFakeTimers();
    mocks.native
      .mockResolvedValueOnce([{ ...main, exe: undefined, cmd: [] }])
      .mockResolvedValueOnce([main]);
    const observation = observeProcesses('classic', 275);
    await vi.advanceTimersByTimeAsync(100);
    expect(await observation).toEqual([
      { pid: 42, executablePath: main.exe, args: [], startTime: 1n },
    ]);
    expect(mocks.native.mock.calls.map(([timeout]) => timeout)).toEqual([275, 175]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('confirms absence only when a subsequent snapshot no longer contains the partial process', async () => {
    vi.useFakeTimers();
    mocks.native
      .mockResolvedValueOnce([{ ...main, exe: undefined, cmd: [] }])
      .mockResolvedValueOnce([]);
    const observation = observeProcesses('classic', 275);
    await vi.advanceTimersByTimeAsync(100);
    expect(await observation).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('uses the Windows bridge for a mounted Windows executable in WSL', async () => {
    mocks.wsl.mockReturnValue(true);
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    mocks.execFile.mockImplementation((_file, _args, _options, callback) =>
      callback(
        null,
        JSON.stringify([
          { ProcessId: 42, Name: main.name, ExecutablePath: main.exe, CommandLine: main.exe },
        ]),
      ),
    );
    expect(await observeProcesses('classic')).toEqual([
      { pid: 42, executablePath: '/mnt/c/Apps/Antigravity.exe', args: [] },
    ]);
    expect(mocks.native).not.toHaveBeenCalled();
    expect(mocks.execFile.mock.calls[0][0]).toBe(
      '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
    );
  });
  it('bounds a stalled native query and releases the timer', async () => {
    vi.useFakeTimers();
    mocks.native.mockReturnValue(new Promise(() => {}));
    const failure = expect(observeProcesses('classic', 275)).rejects.toMatchObject({
      messageKey: 'process-runtime.probe-failed',
    });
    await vi.advanceTimersByTimeAsync(275);
    await failure;
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does not expose native errors to the renderer', async () => {
    mocks.native.mockRejectedValue(new Error('private command line'));
    await expect(observeProcesses('classic')).rejects.toMatchObject({
      messageKey: 'process-runtime.probe-failed',
      message: 'Antigravity process operation: probe-failed',
    });
  });
  it('preserves the existing CRT parser for the Windows bridge', () => {
    expect(parseProcessArguments('app.exe --title="a\\"b" "C:\\My Data\\\\"')).toEqual([
      'app.exe',
      '--title=a"b',
      'C:\\My Data\\',
    ]);
  });
});
