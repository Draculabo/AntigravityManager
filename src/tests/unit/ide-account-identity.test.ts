// @vitest-environment node
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ProcessInfo } from '@draculabo/sysinfo-process-enhanced';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  confirmIdeAccountIdentity,
  inspectIdeAccountIdentities,
} from '@/modules/antigravity-runtime/ideAccountIdentity';
import { switchContext } from '../support/runtime-switch-fixture';

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
const originalPlatform = process.platform;
vi.mock('@/shared/platform/nativeProcessQuery', () => ({ readNativeProcessSnapshot: mocks.read }));

const root: ProcessInfo = {
  pid: 10,
  parentPid: 1,
  name: 'Antigravity IDE.exe',
  exe: 'C:/fixture/ide.exe',
  startTime: 100n,
  cmd: [],
};
const context = { ...switchContext, target: 'ide' as const, executablePath: root.exe! };
const selectedProcess = {
  pid: root.pid,
  executablePath: context.executablePath,
  startTime: root.startTime,
  args: root.cmd,
};
let server: http.Server;
let port: number;
let auth: unknown;
let user: unknown;
let headersValid: boolean;
let requests: string[];
let home: string;

function writeDiscovery(contents: unknown): string {
  const directory = path.join(home, '.gemini', 'antigravity', 'daemon');
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `hub_${port}.json`);
  fs.writeFileSync(file, JSON.stringify(contents));
  return file;
}

function writeSizedDiscovery(size: number): void {
  const discovery = { pid: 12, httpPort: port, csrfToken: 'synthetic-csrf', metadata: 'é' };
  discovery.metadata += 'x'.repeat(size - Buffer.byteLength(JSON.stringify(discovery)));
  writeDiscovery(discovery);
}

/** CLI 1.5.2+ receives its CSRF token through the environment, not argv. */
function envTokenHub(overrides: Partial<ProcessInfo> = {}): ProcessInfo {
  const base = hub(overrides);
  return {
    ...base,
    cmd: base.cmd.filter((value) => value !== '--csrf_token' && value !== 'synthetic-csrf'),
  };
}

function hub(overrides: Partial<ProcessInfo> = {}): ProcessInfo {
  const name = process.platform === 'win32' ? 'agy.exe' : 'agy';
  return {
    pid: 12,
    parentPid: 11,
    name,
    exe: `C:/fixture/home/.gemini/bin/${name}`,
    startTime: 102n,
    cmd: [
      name,
      '--hub',
      `--hub-port=${port}`,
      '--csrf_token',
      'synthetic-csrf',
      '--app_data_dir=antigravity',
    ],
    ...overrides,
  };
}
const host: ProcessInfo = {
  pid: 11,
  parentPid: root.pid,
  name: 'extension-host',
  exe: root.exe,
  startTime: 101n,
  cmd: [],
};

beforeEach(async () => {
  auth = { authResult: { hasValidAuth: true } };
  user = { userStatus: { email: 'TARGET@example.org', extraProviderField: true } };
  requests = [];
  headersValid = true;
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ide-identity-'));
  vi.spyOn(os, 'homedir').mockReturnValue(home);
  server = http.createServer((request, response) => {
    requests.push(request.url ?? '');
    headersValid &&=
      request.method === 'POST' && request.headers['x-codeium-csrf-token'] === 'synthetic-csrf';
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(request.url?.endsWith('GetAuthStatus') ? auth : user));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  mocks.read.mockReset().mockImplementation(async () => [root, host, hub()]);
});
afterEach(async () => {
  vi.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
  Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe('IDE Agent identity confirmation', () => {
  it.each(['win32', 'linux', 'darwin'])(
    'confirms %s Agent identity through the launched IDE descendant only',
    async (platform) => {
      Object.defineProperty(process, 'platform', { value: platform, configurable: true });
      const selected =
        platform === 'darwin'
          ? {
              ...context,
              executablePath: '/Applications/Antigravity IDE.app/Contents/MacOS/Electron',
            }
          : context;
      if (platform === 'darwin') {
        mocks.read.mockResolvedValue([
          { ...root, exe: selected.executablePath, name: 'Electron' },
          { ...host, exe: selected.executablePath },
          hub({ exe: '/Users/fixture/.gemini/bin/agy' }),
        ]);
      }
      await confirmIdeAccountIdentity(selected, root.pid, 'target@example.org', 1500);
      expect(headersValid).toBe(true);
      expect(requests).toEqual([
        '/exa.language_server_pb.LanguageServerService/GetAuthStatus',
        '/exa.language_server_pb.LanguageServerService/GetUserStatus',
      ]);
      expect(mocks.read).toHaveBeenCalledTimes(2);
    },
  );
  it.each([
    [
      'another account',
      { authResult: { hasValidAuth: true } },
      { userStatus: { email: 'other@example.org' } },
    ],
    [
      'expired authentication',
      { authResult: { hasValidAuth: false } },
      { userStatus: { email: 'target@example.org' } },
    ],
    [
      'changed response schema',
      { signedIn: true },
      { userStatus: { email: 'target@example.org' } },
    ],
    ['missing identity', { authResult: { hasValidAuth: true } }, { userStatus: {} }],
  ])(
    'rejects %s without leaking returned provider data',
    async (_label, authResponse, userResponse) => {
      auth = authResponse;
      user = userResponse;
      await expect(
        confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 80),
      ).rejects.toMatchObject({ messageKey: 'process-runtime.switched-identity-unconfirmed' });
    },
  );
  it('waits for the Windows IDE Agent when it starts well after the desktop', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    const now = Date.now.bind(Date);
    let elapsed = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + elapsed);
    mocks.read.mockResolvedValueOnce([root, host]).mockImplementation(async () => {
      elapsed = 90_000;
      return [root, host, hub()];
    });

    try {
      await confirmIdeAccountIdentity(context, root.pid, 'target@example.org');
    } finally {
      clock.mockRestore();
    }
  });

  it('does not query a standalone CLI or a different IDE profile', async () => {
    mocks.read.mockResolvedValue([
      root,
      host,
      hub({ parentPid: 999 }),
      hub({ pid: 13, cmd: ['agy.exe'] }),
    ]);
    await expect(
      confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 50),
    ).rejects.toThrow();
    expect(requests).toEqual([]);
  });
  it('does not accept an identity from a hub that retires during confirmation', async () => {
    mocks.read.mockResolvedValueOnce([root, host, hub()]).mockResolvedValue([root, host]);
    await expect(
      confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 80),
    ).rejects.toThrow();
    expect(requests).toHaveLength(2);
  });
  it('does not accept a matching hub when the launched main process has been replaced', async () => {
    mocks.read
      .mockResolvedValueOnce([root, host, hub()])
      .mockResolvedValue([{ ...root, startTime: 500n }, host, hub()]);
    await expect(
      confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 80),
    ).rejects.toThrow();
  });
  it('reads the CSRF token from the hub discovery file when argv omits it', async () => {
    mocks.read.mockImplementation(async () => [root, host, envTokenHub()]);
    writeDiscovery({
      pid: 12,
      httpPort: port,
      httpsPort: 1,
      lsVersion: '2.35.2',
      csrfToken: 'synthetic-csrf',
    });

    await confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 1500);

    expect(headersValid).toBe(true);
    expect(requests).toHaveLength(2);
  });
  it('accepts a UTF-8 discovery file of exactly 4096 bytes', async () => {
    mocks.read.mockImplementation(async () => [root, host, envTokenHub()]);
    writeSizedDiscovery(4096);

    await confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 1500);

    expect(headersValid).toBe(true);
    expect(requests).toHaveLength(2);
  });
  it('rejects a 4097-byte discovery file even when it fits in 4096 characters', async () => {
    mocks.read.mockImplementation(async () => [root, host, envTokenHub()]);
    writeSizedDiscovery(4097);

    await expect(
      confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 500),
    ).rejects.toMatchObject({ messageKey: 'process-runtime.switched-identity-unconfirmed' });
    expect(requests).toEqual([]);
  });
  it('ends confirmation and closes a stalled discovery read at the deadline', async () => {
    mocks.read.mockImplementation(async () => [root, host, envTokenHub()]);
    const file = writeDiscovery({ pid: 12, httpPort: port, csrfToken: 'synthetic-csrf' });
    const stream = fs.createReadStream(file);
    const closed = once(stream, 'close');
    const readStarted = Promise.withResolvers<void>();
    vi.spyOn(stream, '_read').mockImplementation(() => readStarted.resolve());
    vi.spyOn(fs, 'createReadStream').mockReturnValueOnce(stream);
    vi.useFakeTimers();
    const settled = vi.fn();
    const confirmation = confirmIdeAccountIdentity(
      context,
      root.pid,
      'target@example.org',
      1000,
    ).then(
      () => settled(),
      (error: unknown) => settled(error),
    );

    try {
      await Promise.race([readStarted.promise, confirmation]);
      await vi.advanceTimersByTimeAsync(999);
      expect(settled).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveBeenCalledWith(
        expect.objectContaining({ messageKey: 'process-runtime.switched-identity-unconfirmed' }),
      );
      expect(requests).toEqual([]);
      expect(stream.destroyed).toBe(true);
      await closed;
    } finally {
      vi.useRealTimers();
      stream.destroy();
      await closed;
      await confirmation;
    }
  });
  it.each([
    [
      'another hub process',
      (hubPort: number) => ({ pid: 99, httpPort: hubPort, csrfToken: 'synthetic-csrf' }),
    ],
    ['another port', () => ({ pid: 12, httpPort: 1, csrfToken: 'synthetic-csrf' })],
    [
      'a changed schema',
      (hubPort: number) => ({ pid: 12, httpPort: hubPort, token: 'synthetic-csrf' }),
    ],
  ])('does not use a discovery file written by %s', async (_label, contents) => {
    mocks.read.mockImplementation(async () => [root, host, envTokenHub()]);
    writeDiscovery(contents(port));

    await expect(
      confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 80),
    ).rejects.toMatchObject({ messageKey: 'process-runtime.switched-identity-unconfirmed' });
    expect(requests).toEqual([]);
  });
  it('fails without waiting for the deadline once the launched main process is replaced', async () => {
    mocks.read
      .mockResolvedValueOnce([root, host])
      .mockResolvedValue([{ ...root, startTime: 500n }, host, hub()]);
    const started = Date.now();

    await expect(
      confirmIdeAccountIdentity(context, root.pid, 'target@example.org', 10_000),
    ).rejects.toMatchObject({ messageKey: 'process-runtime.switched-identity-unconfirmed' });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('workspace IDE Agent identity observation', () => {
  it('preserves check order and distinguishes an authenticated mismatch from a match', async () => {
    await expect(
      inspectIdeAccountIdentities([
        { process: selectedProcess, expectedEmail: 'other@example.org' },
        { process: selectedProcess, expectedEmail: ' target@example.org ' },
      ]),
    ).resolves.toEqual(['mismatch', 'matched']);
    expect(headersValid).toBe(true);
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });

  it('preserves the confirmed mismatch when a peer discovery stream stalls', async () => {
    const peerRoot = { ...root, pid: 30 };
    const peerHub = envTokenHub({ pid: 31, parentPid: peerRoot.pid });
    mocks.read.mockResolvedValue([root, host, hub(), peerRoot, peerHub]);
    const file = writeDiscovery({ pid: peerHub.pid, httpPort: port, csrfToken: 'synthetic-csrf' });
    const stream = fs.createReadStream(file);
    const closed = once(stream, 'close');
    vi.spyOn(stream, '_read').mockImplementation(() => {});
    vi.spyOn(fs, 'createReadStream').mockReturnValueOnce(stream);

    try {
      await expect(
        inspectIdeAccountIdentities([
          { process: selectedProcess, expectedEmail: 'other@example.org' },
          {
            process: { ...selectedProcess, pid: peerRoot.pid },
            expectedEmail: 'target@example.org',
          },
        ]),
      ).resolves.toEqual(['mismatch', 'unavailable']);
      expect(mocks.read).toHaveBeenCalledTimes(2);
    } finally {
      stream.destroy();
      await closed;
    }
  });

  it.each([
    ['no active authentication', { authResult: { hasValidAuth: false } }],
    ['an unknown authentication response', { signedIn: true }],
  ])('reports %s as unavailable', async (_label, response) => {
    auth = response;
    await expect(
      inspectIdeAccountIdentities([
        { process: selectedProcess, expectedEmail: 'else@example.org' },
      ]),
    ).resolves.toEqual(['unavailable']);
  });

  it('rejects an old process identity without querying its replacement', async () => {
    const process = { ...selectedProcess, startTime: 50n };
    await expect(
      inspectIdeAccountIdentities([{ process, expectedEmail: 'target@example.org' }]),
    ).resolves.toEqual(['unavailable']);
    expect(requests).toEqual([]);
  });

  it('returns unavailable when a native snapshot outlives the observation deadline', async () => {
    const pending = Promise.withResolvers<ProcessInfo[]>();
    mocks.read.mockReturnValueOnce(pending.promise);
    vi.useFakeTimers();
    const observation = inspectIdeAccountIdentities([
      { process: selectedProcess, expectedEmail: 'target@example.org' },
    ]);
    try {
      await vi.advanceTimersByTimeAsync(2500);
      await expect(observation).resolves.toEqual(['unavailable']);
      pending.resolve([root, host, hub()]);
      await vi.advanceTimersByTimeAsync(10);
      expect(requests).toEqual([]);
    } finally {
      vi.useRealTimers();
      pending.resolve([]);
    }
  });

  it.each(['target@example.org', 'else@example.org'])(
    'discards the outcome for %s when a hub retires before the final snapshot',
    async (expectedEmail) => {
      mocks.read.mockResolvedValueOnce([root, host, hub()]).mockResolvedValue([root, host]);
      await expect(
        inspectIdeAccountIdentities([{ process: selectedProcess, expectedEmail }]),
      ).resolves.toEqual(['unavailable']);
      expect(requests).toHaveLength(2);
    },
  );

  it('uses an explicit discovery home without falling back to the host home', async () => {
    mocks.read.mockImplementation(async () => [root, host, envTokenHub()]);
    const hostDiscovery = writeDiscovery({ pid: 12, httpPort: port, csrfToken: 'synthetic-csrf' });
    const scopedHome = path.join(home, 'scoped-home');
    const check = {
      process: selectedProcess,
      expectedEmail: 'target@example.org',
      discoveryHome: scopedHome,
    };
    await expect(inspectIdeAccountIdentities([check])).resolves.toEqual(['unavailable']);
    expect(requests).toEqual([]);

    const scopedDiscovery = path.join(scopedHome, path.relative(home, hostDiscovery));
    fs.mkdirSync(path.dirname(scopedDiscovery), { recursive: true });
    fs.copyFileSync(hostDiscovery, scopedDiscovery);
    await expect(inspectIdeAccountIdentities([check])).resolves.toEqual(['matched']);
  });
});
