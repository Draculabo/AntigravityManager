// @vitest-environment node
import type { ExecFileOptions } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { openAppConversation } from '@/modules/antigravity-runtime/openAppConversation';
import type { LaunchContext } from '@/modules/antigravity-runtime/types';

const mocks = vi.hoisted(() => ({
  execFile:
    vi.fn<
      (
        file: string,
        args: string[],
        options: ExecFileOptions,
        callback: (error: Error | null, result: { stdout: string }) => void,
      ) => void
    >(),
  startFromContext: vi.fn(),
}));

vi.mock('node:child_process', () => ({ execFile: mocks.execFile }));
vi.mock('@/modules/antigravity-runtime/launch', () => ({
  startFromContext: mocks.startFromContext,
}));

const conversation = 'ade9db92-8a4e-4f7b-997c-672bd7815db1';
const targetId = 'a'.repeat(32);
const appOrigin = 'https://127.0.0.1:23456';

async function withLocalApp(
  respond: (response: ServerResponse, port: number) => void,
  verify: (context: LaunchContext, requests: string[]) => Promise<void>,
): Promise<void> {
  const requests: string[] = [];
  let port = 0;
  const server = createServer((request, response) => {
    requests.push(request.url ?? '');
    respond(response, port);
  });
  const directory = await mkdtemp(join(tmpdir(), 'agm-app-open-'));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('The local App fixture has no TCP address.');
    }
    port = address.port;
    await writeFile(join(directory, 'DevToolsActivePort'), `${port}\n`);
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    const executablePath = join(directory, 'fixture.exe');
    const args = ['--remote-debugging-port=0'];
    mocks.execFile.mockImplementation((_file, _args, _options, callback) => {
      callback(null, { stdout: `  TCP  127.0.0.1:${port}  0.0.0.0:0  LISTENING  1234\n` });
    });
    await verify(
      {
        target: 'classic',
        executablePath,
        args,
        defaultUserDataDir: directory,
        pathOptions: {},
        processes: [{ pid: 1234, executablePath, args }],
      },
      requests,
    );
  } finally {
    Object.defineProperty(process, 'platform', platform);
    vi.unstubAllGlobals();
    mocks.startFromContext.mockReset();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}

it('opens the selected conversation through the owned local App window', async () => {
  let activeUrl = `${appOrigin}/`;
  class AppWindow extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }

    send(message: string): void {
      const request = JSON.parse(message);
      if (request.method === 'Page.navigate') {
        activeUrl = request.params.url;
        queueMicrotask(() =>
          this.dispatchEvent(
            new MessageEvent('message', {
              data: JSON.stringify({ id: request.id, result: {} }),
            }),
          ),
        );
      }
    }

    close(): void {}
  }

  await withLocalApp(
    (response, port) =>
      response.end(
        JSON.stringify([
          {
            id: targetId,
            type: 'page',
            url: activeUrl,
            webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
          },
        ]),
      ),
    async (context, requests) => {
      vi.stubGlobal('WebSocket', AppWindow);
      await openAppConversation(context, conversation);
      expect(activeUrl).toBe(`${appOrigin}/c/${conversation}`);
      expect(requests).toEqual(['/json/list', '/json/list']);
    },
  );
});

it('refuses a redirect from the local window list', async () => {
  await withLocalApp(
    (response) => response.writeHead(302, { Location: '/redirected' }).end(),
    async (context, requests) => {
      await expect(openAppConversation(context, conversation)).rejects.toThrow(
        'did not return a window list',
      );
      expect(requests).toEqual(['/json/list']);
    },
  );
});

it('stops reading an oversized window list', async () => {
  await withLocalApp(
    (response) => response.end(Buffer.alloc(128 * 1024 + 1)),
    async (context, requests) => {
      await expect(openAppConversation(context, conversation)).rejects.toThrow(
        'oversized window list',
      );
      expect(requests).toEqual(['/json/list']);
    },
  );
});
