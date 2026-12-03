import { execFile } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import axios from 'axios';
import { z } from 'zod';
import { startFromContext } from './launch';
import type { LaunchContext } from './types';

const run = promisify(execFile);
const uuid = z.string().uuid();
const debugTarget = z.object({
  id: z.string().regex(/^[\da-f]{32}$/i),
  type: z.string(),
  url: z.string(),
  webSocketDebuggerUrl: z.url().optional(),
});

async function readTargets(port: number) {
  const { data: body, status } = await axios.get<unknown>(`http://127.0.0.1:${port}/json/list`, {
    maxRedirects: 0,
    proxy: false,
    responseType: 'stream',
    signal: AbortSignal.timeout(2_000),
    validateStatus: () => true,
  });
  if (!(body instanceof Readable)) {
    throw new Error('Antigravity did not return a window list.');
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    if (status < 200 || status >= 300) {
      throw new Error('Antigravity did not return a window list.');
    }
    for await (const chunk of body) {
      if (!Buffer.isBuffer(chunk)) {
        throw new Error('Antigravity returned an invalid window list response.');
      }
      total += chunk.byteLength;
      if (total > 128 * 1024) {
        throw new Error('Antigravity returned an oversized window list.');
      }
      chunks.push(chunk);
    }
  } finally {
    body.destroy();
  }
  return z.array(debugTarget).parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

function dispatchNavigation(socketUrl: string, url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl);
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      socket.close();
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };
    const timeout = setTimeout(() => finish(new Error('Antigravity navigation timed out.')), 2500);
    socket.addEventListener('error', () =>
      finish(new Error('Antigravity navigation disconnected.')),
    );
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ id: 1, method: 'Page.navigate', params: { url } }));
    });
    socket.addEventListener('message', ({ data }) => {
      if (typeof data !== 'string' || data.length > 16_384) {
        return;
      }
      try {
        const message = z
          .object({
            id: z.literal(1),
            result: z.object({ errorText: z.string().optional() }).optional(),
          })
          .safeParse(JSON.parse(data));
        if (message.success) {
          if (!message.data.result || message.data.result.errorText) {
            finish(new Error('Antigravity rejected the conversation route.'));
          } else {
            socket.send(JSON.stringify({ id: 2, method: 'Page.bringToFront' }));
            finish();
          }
        }
      } catch {
        finish(new Error('Antigravity returned an invalid navigation result.'));
      }
    });
  });
}

export async function openAppConversation(context: LaunchContext, conversationId: string) {
  const id = uuid.parse(conversationId).toLowerCase();
  const unavailable =
    'Direct conversation opening requires a running Antigravity App with a local debugging connection.';
  if (process.platform !== 'win32' || context.target !== 'classic') {
    throw new Error(unavailable);
  }
  const marker = join(
    context.pathOptions.userDataDir ?? context.defaultUserDataDir,
    'DevToolsActivePort',
  );
  const markerInfo = await lstat(marker).catch(() => null);
  if (!markerInfo?.isFile() || markerInfo.size > 256) {
    throw new Error(unavailable);
  }
  const lines = (await readFile(marker, 'utf8')).trim().split(/\r?\n/);
  const port = Number(lines[0]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(unavailable);
  }
  const netstat = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'netstat.exe');
  const { stdout } = await run(netstat, ['-ano', '-p', 'TCP'], {
    windowsHide: true,
    timeout: 2_000,
    maxBuffer: 1024 * 1024,
  });
  const listeners = new Set(
    [
      ...stdout.matchAll(
        new RegExp(
          `^\\s*TCP\\s+127\\.0\\.0\\.1:${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)\\s*$`,
          'gmi',
        ),
      ),
    ].map((match) => Number(match[1])),
  );
  if (
    !context.processes.some(
      ({ pid, args }) => listeners.has(pid) && args.includes('--remote-debugging-port=0'),
    )
  ) {
    throw new Error(unavailable);
  }
  const targets = (await readTargets(port)).filter((target) => {
    const url = URL.parse(target.url);
    return (
      target.type === 'page' &&
      url?.protocol === 'https:' &&
      url.hostname === '127.0.0.1' &&
      !!url.port &&
      !url.username &&
      !url.password &&
      (url.pathname === '/' || /^\/c\/[\da-f-]{36}$/i.test(url.pathname)) &&
      target.webSocketDebuggerUrl === `ws://127.0.0.1:${port}/devtools/page/${target.id}`
    );
  });
  const target = targets.length === 1 ? targets[0] : undefined;
  if (!target?.webSocketDebuggerUrl) {
    throw new Error('Antigravity does not have a single local conversation window.');
  }
  await startFromContext(context);
  const requested = new URL(`/c/${id}`, target.url);
  await dispatchNavigation(target.webSocketDebuggerUrl, requested.href);
  for (let retry = 0; retry < 5; retry++) {
    const current = (await readTargets(port)).find((item) => item.id === target.id);
    const page = current && URL.parse(current.url);
    if (page?.origin === requested.origin && page.pathname === requested.pathname) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Antigravity did not confirm the requested conversation.');
}
