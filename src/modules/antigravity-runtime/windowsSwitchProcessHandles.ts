import path from 'node:path';
import type { KoffiFunc } from 'koffi';
import { processError } from './processErrors';

const QUERY_AND_SYNCHRONIZE = 0x101000;
const PROCESS_TERMINATE = 0x0001;
const TH32CS_SNAPPROCESS = 0x0002;
const WAIT_OBJECT_0 = 0;
const WAIT_TIMEOUT = 258;
const ERROR_NO_MORE_FILES = 18;
const ERROR_INVALID_PARAMETER = 87;
const UNIX_EPOCH_FILETIME = 116444736000000000n;
const FILETIME_TICKS_PER_SECOND = 10000000n;

export interface WindowsSwitchProcessHandle {
  creationTime: bigint;
  hasExited(): boolean;
  terminate(): void;
  close(): void;
}

interface ProcessEntry {
  size: number;
  pid: number;
  parentPid: number;
}

export async function openWindowsSwitchProcessHandles() {
  const root = process.env.SystemRoot;
  if (!root || !path.win32.isAbsolute(root)) {
    throw processError('system-directory-unavailable');
  }
  const { default: koffi } = await import('koffi');
  const kernel = koffi.load(path.win32.join(root, 'System32', 'Kernel32.dll'));
  try {
    const open = kernel.func(
      'void * __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)',
    ) as KoffiFunc<(access: number, inherit: number, pid: number) => bigint | null>;
    const close = kernel.func('int __stdcall CloseHandle(void *handle)') as KoffiFunc<
      (handle: bigint) => number
    >;
    const wait = kernel.func(
      'uint32_t __stdcall WaitForSingleObject(void *handle, uint32_t ms)',
    ) as KoffiFunc<(handle: bigint, ms: number) => number>;
    const times = kernel.func(
      'int __stdcall GetProcessTimes(void *handle, _Out_ uint64_t *created, _Out_ uint64_t *exited, _Out_ uint64_t *kernel, _Out_ uint64_t *user)',
    ) as KoffiFunc<
      (
        handle: bigint,
        created: bigint[],
        exited: bigint[],
        kernel: bigint[],
        user: bigint[],
      ) => number
    >;
    const terminate = kernel.func(
      'int __stdcall TerminateProcess(void *handle, uint32_t code)',
    ) as KoffiFunc<(handle: bigint, code: number) => number>;
    const lastError = kernel.func('uint32_t __stdcall GetLastError()') as KoffiFunc<() => number>;
    const imageName = kernel.func(
      'int __stdcall QueryFullProcessImageNameW(void *handle, uint32_t flags, void *name, _Inout_ uint32_t *size)',
    ) as KoffiFunc<(handle: bigint, flags: number, name: Buffer, size: number[]) => number>;
    const systemTime = kernel.func(
      'void __stdcall GetSystemTimePreciseAsFileTime(_Out_ uint64_t *time)',
    ) as KoffiFunc<(time: bigint[]) => void>;
    const processEntry = koffi.struct({
      size: 'uint32_t',
      usage: 'uint32_t',
      pid: 'uint32_t',
      heap: 'uintptr_t',
      module: 'uint32_t',
      threads: 'uint32_t',
      parentPid: 'uint32_t',
      priority: 'int32_t',
      flags: 'uint32_t',
      executable: koffi.array('uint16_t', 260),
    });
    const snapshot = kernel.func(
      'void * __stdcall CreateToolhelp32Snapshot(uint32_t flags, uint32_t pid)',
    ) as KoffiFunc<(flags: number, pid: number) => bigint | null>;
    const first: KoffiFunc<(handle: bigint, entry: ProcessEntry) => number> = kernel.func(
      '__stdcall',
      'Process32FirstW',
      'int',
      ['void *', koffi.inout(koffi.pointer(processEntry))],
    );
    const next: typeof first = kernel.func('__stdcall', 'Process32NextW', 'int', [
      'void *',
      koffi.inout(koffi.pointer(processEntry)),
    ]);

    const failure = (reason: 'probe-failed' | 'close-failed', windowsErrorCode = lastError()) =>
      processError(reason, undefined, windowsErrorCode);
    const hasExited = (handle: bigint) => {
      const status = wait(handle, 0);
      if (status === WAIT_OBJECT_0) {
        return true;
      }
      if (status === WAIT_TIMEOUT) {
        return false;
      }
      throw failure('probe-failed');
    };
    const creationTime = (handle: bigint) => {
      const value = [0n];
      if (!times(handle, value, [0n], [0n], [0n])) {
        throw failure('probe-failed');
      }
      return value[0];
    };

    return {
      pin(
        pid: number,
        startTime: bigint,
        executablePath?: string,
      ): WindowsSwitchProcessHandle | undefined {
        const handle = open(QUERY_AND_SYNCHRONIZE, 0, pid);
        if (!handle) {
          const code = lastError();
          if (code === ERROR_INVALID_PARAMETER) {
            return undefined;
          }
          throw failure('probe-failed', code);
        }
        let retained = false;
        try {
          const created = creationTime(handle);
          if (
            hasExited(handle) ||
            (created - UNIX_EPOCH_FILETIME) / FILETIME_TICKS_PER_SECOND !== startTime
          ) {
            return undefined;
          }
          if (executablePath) {
            const name = Buffer.alloc(65536);
            const size = [name.length / 2];
            if (!imageName(handle, 0, name, size)) {
              throw failure('probe-failed');
            }
            if (
              path.win32.normalize(name.toString('utf16le', 0, size[0] * 2)).toLowerCase() !==
              path.win32.normalize(executablePath).toLowerCase()
            ) {
              return undefined;
            }
          }
          retained = true;
          return {
            creationTime: created,
            hasExited: () => hasExited(handle),
            terminate: () => {
              if (hasExited(handle)) {
                return;
              }
              // The retained query handle keeps the PID reserved while termination access is opened.
              const target = open(QUERY_AND_SYNCHRONIZE | PROCESS_TERMINATE, 0, pid);
              if (!target) {
                const code = lastError();
                if (!hasExited(handle)) {
                  throw failure('close-failed', code);
                }
                return;
              }
              try {
                if (creationTime(target) !== created) {
                  throw processError('exit-unconfirmed');
                }
                if (!hasExited(target) && !terminate(target, 1)) {
                  const code = lastError();
                  if (!hasExited(target)) {
                    throw failure('close-failed', code);
                  }
                }
              } finally {
                close(target);
              }
            },
            close: () => {
              close(handle);
            },
          };
        } finally {
          if (!retained) {
            close(handle);
          }
        }
      },
      parents() {
        const observedAt = [0n];
        systemTime(observedAt);
        const handle = snapshot(TH32CS_SNAPPROCESS, 0);
        if (!handle || BigInt.asIntN(64, handle) === -1n) {
          throw failure('probe-failed');
        }
        try {
          const entry = { size: koffi.sizeof(processEntry), pid: 0, parentPid: 0 };
          const byPid = new Map<number, number>();
          for (let available = first(handle, entry); available; available = next(handle, entry)) {
            byPid.set(entry.pid, entry.parentPid);
          }
          if (lastError() !== ERROR_NO_MORE_FILES) {
            throw failure('probe-failed');
          }
          return { byPid, observedAt: observedAt[0] };
        } finally {
          close(handle);
        }
      },
      close: () => kernel.unload(),
    };
  } catch (error) {
    kernel.unload();
    throw error;
  }
}
