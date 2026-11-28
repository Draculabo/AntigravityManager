import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { NativeTrafficSnapshotSchema, type NativeTrafficSnapshot } from '../contracts';
import type { ActivityRoot } from '../local-sessions';

const scanTimeoutMs = 90_000;
let trafficInProgress: Promise<NativeTrafficSnapshot> | undefined;

export function readNativeTrafficInWorker(roots: ActivityRoot[], now: number) {
  trafficInProgress ??= scan(roots, now).finally(() => {
    trafficInProgress = undefined;
  });
  return trafficInProgress;
}

function scan(roots: ActivityRoot[], now: number) {
  const worker = new Worker(join(__dirname, 'native-usage.worker.js'), {
    name: 'native-client-usage',
    workerData: { roots, now },
  });
  const reading = new Promise<NativeTrafficSnapshot>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Native usage scan timed out.')),
      scanTimeoutMs,
    );
    worker.once('message', (message: unknown) => {
      clearTimeout(timer);
      const parsed = NativeTrafficSnapshotSchema.safeParse(message);
      if (parsed.success) {
        resolve(parsed.data);
      } else {
        reject(parsed.error);
      }
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    worker.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Native usage worker exited before returning results (code ${code}).`));
    });
  }).finally(async () => {
    await worker.terminate();
  });
  worker.unref();
  return reading;
}
