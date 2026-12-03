import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openWindowsSwitchProcessHandles } from '@/modules/antigravity-runtime/windowsSwitchProcessHandles';

const native = vi.hoisted(() => ({
  open: vi.fn(),
  times: vi.fn(),
  wait: vi.fn(),
  terminate: vi.fn(),
  close: vi.fn(),
  unload: vi.fn(),
}));

vi.mock('koffi', () => ({
  default: {
    struct: vi.fn(),
    array: vi.fn(),
    pointer: vi.fn(),
    inout: vi.fn(),
    load: () => ({
      unload: native.unload,
      func: (declaration: string) => {
        if (declaration.includes(' OpenProcess(')) {
          return native.open;
        }
        if (declaration.includes(' GetProcessTimes(')) {
          return native.times;
        }
        if (declaration.includes(' WaitForSingleObject(')) {
          return native.wait;
        }
        if (declaration.includes(' TerminateProcess(')) {
          return native.terminate;
        }
        if (declaration.includes(' CloseHandle(')) {
          return native.close;
        }
        return vi.fn();
      },
    }),
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SystemRoot', 'C:\\Windows');
  native.open.mockReturnValueOnce(100n).mockReturnValueOnce(101n);
  native.wait.mockReturnValue(258);
  native.terminate.mockReturnValue(1);
  native.close.mockReturnValue(1);
});

afterEach(() => vi.unstubAllEnvs());

it.each([false, true])(
  'validates creation time on the terminating handle within the same snapshot second (mismatch=%s)',
  async (mismatch) => {
    const created = 116444736100000001n;
    native.times.mockImplementation((handle: bigint, value: bigint[]) => {
      value[0] = handle === 101n && mismatch ? created + 1n : created;
      return 1;
    });
    const scope = await openWindowsSwitchProcessHandles();
    try {
      const pinned = scope.pin(421, 10n);
      if (!pinned) {
        throw new Error('Expected the known process to be pinned');
      }
      try {
        if (mismatch) {
          expect(() => pinned.terminate()).toThrow(
            expect.objectContaining({ messageKey: 'process-runtime.exit-unconfirmed' }),
          );
          expect(native.terminate).not.toHaveBeenCalled();
        } else {
          pinned.terminate();
          expect(native.terminate).toHaveBeenCalledExactlyOnceWith(101n, 1);
        }
      } finally {
        pinned.close();
      }
    } finally {
      scope.close();
    }
    expect(native.close.mock.calls).toEqual([[101n], [100n]]);
    expect(native.unload).toHaveBeenCalledOnce();
  },
);
