import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectOpenCodeInstallation,
  extractOpenCodeVersion,
  findInPath,
} from '@/modules/proxy-gateway/opencode-sync/opencode-installation';
import { probeVersion } from '@/modules/proxy-gateway/agent-tools/version-probe';

vi.mock('node:child_process', () => {
  const execFile = vi.fn(
    (
      _file: string,
      _args: string[],
      _options: object,
      done: (error: null, result: { stdout: string; stderr: string }) => void,
    ) => {
      done(null, { stdout: '1.2.3', stderr: '' });
    },
  );
  return { default: { execFile }, execFile };
});

const temporaryDirectories: string[] = [];

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'antigravity-opencode-path-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

describe('OpenCode installation detection', () => {
  it('refreshes after replacement and retries unknown and failed probes', async () => {
    const file = join(await createTemporaryDirectory(), 'tool');
    await writeFile(file, 'one');
    const run = vi
      .fn<() => Promise<string | null>>()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce('unknown')
      .mockResolvedValueOnce('1.0.0')
      .mockResolvedValue('2.0.0');
    await expect(probeVersion(file, run)).rejects.toThrow('timeout');
    await expect(probeVersion(file, run)).resolves.toBe('unknown');
    await expect(Promise.all([probeVersion(file, run), probeVersion(file, run)])).resolves.toEqual([
      '1.0.0',
      '1.0.0',
    ]);
    await writeFile(file, 'replacement');
    await expect(probeVersion(file, run)).resolves.toBe('2.0.0');
    expect(run).toHaveBeenCalledTimes(4);
  });

  it.runIf(process.platform === 'win32')(
    'passes a single version argument through a Windows shim in a special path',
    async () => {
      const dir = join(await createTemporaryDirectory(), 'CLI & tools (local)!');
      await mkdir(dir);
      await writeFile(
        join(dir, 'opencode.cmd'),
        '@echo off\r\nif "%*"=="--version" echo 1.2.3\r\n',
      );
      vi.stubEnv('PATH', dir);
      await expect(findInPath('opencode', 'win32')).resolves.toBe(join(dir, 'opencode.cmd'));
      await expect(detectOpenCodeInstallation()).resolves.toEqual({
        installed: true,
        version: '1.2.3',
      });
      expect(execFile).toHaveBeenCalledWith(
        process.env.ComSpec ?? 'cmd.exe',
        ['/d', '/v:off', '/s', '/c', '""' + join(dir, 'opencode.cmd') + '" --version"'],
        {
          encoding: 'utf8',
          windowsVerbatimArguments: true,
          timeout: 5000,
          maxBuffer: 65536,
          windowsHide: true,
        },
        expect.any(Function),
      );
      await expect(detectOpenCodeInstallation()).resolves.toEqual({
        installed: true,
        version: '1.2.3',
      });
      expect(execFile).toHaveBeenCalledTimes(1);
    },
  );

  it('extracts a semantic version from CLI output', () => {
    expect(extractOpenCodeVersion('opencode v1.2.3\n')).toBe('1.2.3');
    expect(extractOpenCodeVersion('opencode/0.9.7')).toBe('0.9.7');
    expect(extractOpenCodeVersion('0.9.7-beta.1')).toBe('0.9.7');
  });

  it('returns the unknown fallback for a custom version format', () => {
    expect(extractOpenCodeVersion('\nOpenCode nightly-2026-08-03\n')).toBe('unknown');
    expect(extractOpenCodeVersion('   ')).toBe('unknown');
  });

  it('returns the first Windows PATH match using the extension order', async () => {
    const firstDirectory = await createTemporaryDirectory();
    const secondDirectory = await createTemporaryDirectory();
    await writeFile(join(firstDirectory, 'opencode.cmd'), '');
    await writeFile(join(secondDirectory, 'opencode.exe'), '');

    await expect(
      findInPath('opencode', 'win32', `${firstDirectory};${secondDirectory}`),
    ).resolves.toBe(join(firstDirectory, 'opencode.cmd'));
  });

  it('checks Windows executable extensions in exe, cmd, bat order', async () => {
    const directory = await createTemporaryDirectory();
    await Promise.all([
      writeFile(join(directory, 'opencode.bat'), ''),
      writeFile(join(directory, 'opencode.cmd'), ''),
      writeFile(join(directory, 'opencode.exe'), ''),
    ]);

    await expect(findInPath('opencode', 'win32', directory)).resolves.toBe(
      join(directory, 'opencode.exe'),
    );
  });

  it('returns null when PATH contains no matching executable', async () => {
    const directory = await createTemporaryDirectory();

    await expect(findInPath('opencode', 'linux', directory)).resolves.toBeNull();
  });
});
