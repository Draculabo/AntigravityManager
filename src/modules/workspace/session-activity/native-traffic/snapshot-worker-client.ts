import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { NativeTrafficSnapshotSchema, type NativeTrafficSnapshot } from '../contracts';
import type { ActivityRoot } from '../local-sessions';

const scanTimeoutMs = 90_000;
let trafficInProgress: { key: string; promise: Promise<NativeTrafficSnapshot> } | undefined;
let trafficCache: { key: string; snapshot: NativeTrafficSnapshot } | undefined;

export function readNativeTrafficInWorker(roots: ActivityRoot[], now: number) {
  const key = roots
    .map(({ storage, dataDir, workspacePath }) => `${storage}:${dataDir}:${workspacePath ?? ''}`)
    .sort()
    .join('|');
  if (trafficCache?.key === key) {
    refresh(roots, now, key).catch(() => undefined);
    return Promise.resolve({ ...trafficCache.snapshot, asOf: now });
  }
  return refresh(roots, now, key);
}

function refresh(roots: ActivityRoot[], now: number, key: string) {
  if (trafficInProgress?.key === key) {
    return trafficInProgress.promise;
  }
  const promise = scan(roots, now)
    .then((snapshot) => {
      if (!snapshot.incomplete || snapshot.records.length > 0) {
        trafficCache = { key, snapshot };
      }
      return snapshot;
    })
    .finally(() => {
      if (trafficInProgress?.key === key) {
        trafficInProgress = undefined;
      }
    });
  trafficInProgress = { key, promise };
  return promise;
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
