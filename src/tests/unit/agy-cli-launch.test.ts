import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveAgyCliExecutablePath,
  startAgyCli,
} from '@/modules/antigravity-runtime/agyCliLaunch';

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  getCachedConfig: vi.fn(),
  loadConfig: vi.fn(),
  detect: vi.fn(),
}));

vi.mock('node:child_process', () => ({ default: { spawn: mocks.spawn }, spawn: mocks.spawn }));
vi.mock('@/modules/config/ipc/manager', () => ({
  ConfigManager: {
    getCachedConfig: mocks.getCachedConfig,
    loadConfig: mocks.loadConfig,
  },
}));
vi.mock('@/modules/antigravity-runtime/binary-patch/agyCliPathDetection', () => ({
  detectAgyCliExecutablePath: mocks.detect,
}));

function createChild() {
  return Object.assign(new EventEmitter(), { unref: vi.fn() });
}

describe('agy CLI launch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCachedConfig.mockReturnValue({ antigravity_cli_executable: 'C:\\tools\\agy.exe' });
    mocks.loadConfig.mockReturnValue({ antigravity_cli_executable: 'C:\\tools\\agy.exe' });
    mocks.detect.mockReturnValue('C:\\tools\\agy.exe');
    mocks.spawn.mockImplementation(() => {
      const child = createChild();
      queueMicrotask(() => child.emit('spawn'));
      return child;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves the configured agy path before falling back to discovery', () => {
    expect(resolveAgyCliExecutablePath()).toBe('C:\\tools\\agy.exe');
    expect(mocks.detect).toHaveBeenCalledWith({ configuredPath: 'C:\\tools\\agy.exe' });
  });

  it('starts the resolved agy executable directly', async () => {
    await startAgyCli();

    expect(mocks.spawn).toHaveBeenCalledWith(
      'C:\\tools\\agy.exe',
      [],
      expect.objectContaining({
        cwd: 'C:\\tools',
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      }),
    );
  });

  it('reports the same missing executable error when neither config nor discovery finds agy', () => {
    mocks.detect.mockReturnValue(null);

    expect(() => resolveAgyCliExecutablePath()).toThrowError(
      expect.objectContaining({ messageKey: 'process-runtime.missing-executable' }),
    );
  });
});
