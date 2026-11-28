import { isAbsolute } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { z } from 'zod';
import { SessionActivityStorageSchema } from '../contracts';
import { readNativeTrafficSnapshot } from './scan-snapshot';

const input = z
  .object({
    now: z.number().int().nonnegative(),
    roots: z.array(
      z.object({
        storage: SessionActivityStorageSchema,
        dataDir: z.string().refine(isAbsolute),
        workspacePath: z.string().refine(isAbsolute).nullable(),
      }),
    ),
  })
  .parse(workerData);
const port = parentPort;
if (!port) {
  throw new Error('Native usage reader requires a worker thread.');
}

readNativeTrafficSnapshot(input.roots, input.now).then(
  (usage) => port.postMessage(usage),
  (cause: unknown) => {
    queueMicrotask(() => {
      throw new Error('Unable to scan native client usage.', { cause });
    });
  },
);
