import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hasOnlySharedAcp, reloadAcpPlugin } from '@/modules/antigravity-runtime/reloadAcpPlugin';

const { snapshot, open } = vi.hoisted(() => ({ snapshot: vi.fn(), open: vi.fn() }));
vi.mock('@/shared/platform/nativeProcessQuery', () => ({ readNativeProcessSnapshot: snapshot }));
vi.mock('@/modules/antigravity-runtime/windowsSwitchProcessHandles', () => ({
  openWindowsSwitchProcessHandles: open,
}));
const platform = process.platform;
const profile = path.resolve('fixture', 'antigravity-acp');
const name = 'agy_acp_server.exe';
const row = {
  pid: process.pid + 10,
  name,
  exe: path.join(profile, 'bin', name),
  cmd: [],
  cwd: profile,
  startTime: 100n,
};
const handle = { terminate: vi.fn(), close: vi.fn() };
it('shares only in-flight discovery and retries after an unavailable snapshot', async () => {
  snapshot.mockRejectedValueOnce(new Error('unavailable'));
  await expect(Promise.all([hasOnlySharedAcp(profile), hasOnlySharedAcp(profile)])).rejects.toThrow(
    'unavailable',
  );
  expect(snapshot).toHaveBeenCalledOnce();
  expect(await hasOnlySharedAcp(profile)).toBe(false);
  expect(snapshot).toHaveBeenCalledTimes(2);
});
it.each(['agy.exe', 'cli_windows_x64.exe'])(
  'distinguishes shared %s from the standalone plugin',
  async (exe) => {
    const cli = { ...row, exe, cmd: [exe, 'acp', '--app-data-dir', 'antigravity-acp'] };
    snapshot
      .mockResolvedValueOnce([cli])
      .mockResolvedValueOnce([cli, row])
      .mockResolvedValueOnce([{ ...cli, cmd: [exe, '--print', 'acp'] }]);
    expect(await hasOnlySharedAcp(profile)).toBe(true);
    expect(await hasOnlySharedAcp(profile)).toBe(false);
    expect(await hasOnlySharedAcp(profile)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(process.kill).not.toHaveBeenCalled();
  },
);
const windows = { pin: vi.fn(), close: vi.fn() };
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(process, 'kill').mockReturnValue(true);
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  snapshot.mockResolvedValue([row]);
  open.mockResolvedValue(windows);
  windows.pin.mockReturnValue(handle);
});
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  vi.restoreAllMocks();
});
it('ignores command text, working directory, sibling installs and unverifiable identities', async () => {
  snapshot.mockResolvedValue([
    { ...row, exe: undefined },
    { ...row, exe: path.join(profile + '-other', name) },
    { ...row, exe: row.exe + '.helper', cmd: [name] },
    { ...row, startTime: 0n },
    { ...row, pid: process.pid },
  ]);
  expect(await reloadAcpPlugin(profile)).toBe(false);
  expect(open).not.toHaveBeenCalled();
  expect(process.kill).not.toHaveBeenCalled();
});
it('checks creation and image again before pinning a PID', async () => {
  snapshot.mockResolvedValueOnce([row]).mockResolvedValueOnce([{ ...row, startTime: 101n }]);
  expect(await reloadAcpPlugin(profile)).toBe(false);
  expect(windows.pin).not.toHaveBeenCalled();
  expect(windows.close).toHaveBeenCalledOnce();
});
it('skips a process that cannot be pinned', async () => {
  windows.pin.mockReturnValueOnce(undefined);
  expect(await reloadAcpPlugin(profile)).toBe(false);
  expect(handle.terminate).not.toHaveBeenCalled();
  expect(process.kill).not.toHaveBeenCalled();
});
it('releases both handles on termination failure', async () => {
  handle.terminate.mockImplementationOnce(() => {
    throw new Error('denied');
  });
  await expect(reloadAcpPlugin(profile)).rejects.toThrow('denied');
  expect(windows.pin).toHaveBeenCalledExactlyOnceWith(row.pid, row.startTime, row.exe);
  expect(handle.close).toHaveBeenCalledOnce();
  expect(windows.close).toHaveBeenCalledOnce();
});
it('signals only the verified POSIX server', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  snapshot.mockResolvedValue([
    { ...row, exe: path.join(profile, 'agy_acp_server') },
    { ...row, pid: row.pid + 1, exe: path.join(profile, 'ide') },
  ]);
  expect(await reloadAcpPlugin(profile)).toBe(true);
  expect(process.kill).toHaveBeenCalledExactlyOnceWith(row.pid, 'SIGTERM');
  expect(open).not.toHaveBeenCalled();
});
