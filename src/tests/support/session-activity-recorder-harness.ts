import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { Worker } from 'node:worker_threads';

export async function runSessionActivityRecorder(
  script: string,
  event: string,
  spool: string,
  input: string,
): Promise<string> {
  const worker = new Worker(script, { argv: [event, spool], stdin: true, stdout: true });
  worker.stdout.setEncoding('utf8');
  let output = '';
  worker.stdout.on('data', (chunk: string) => {
    output += chunk;
  });
  const signal = AbortSignal.timeout(5000);
  try {
    worker.stdin?.end(input);
    const [[code]] = await Promise.all([
      once(worker, 'exit', { signal }),
      finished(worker.stdout, { signal }),
    ]);
    if (code !== 0) {
      throw new Error('Session activity recorder exited with code ' + code);
    }
    return output;
  } finally {
    await worker.terminate();
  }
}
