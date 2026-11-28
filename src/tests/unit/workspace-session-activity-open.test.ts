import type { ExecFileOptions } from 'node:child_process';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SessionActivityRow } from '@/modules/workspace/session-activity/contracts';
import { openActivitySession } from '@/modules/workspace/session-activity/open-session';

const launcher = vi.hoisted(() => ({
  run: vi.fn<
    (
      file: string,
      args: string[],
      options: ExecFileOptions,
      callback: (error: Error | null) => void,
    ) => void
  >(),
  spawn: vi.fn(),
  detect: vi.fn(() => process.execPath),
  config: vi.fn(),
  prepare: vi.fn(),
  openApp: vi.fn(),
  start: vi.fn(),
}));

vi.mock('node:child_process', () => {
  const methods = { execFile: launcher.run, spawn: launcher.spawn };
  return { ...methods, default: methods };
});
vi.mock('@/modules/antigravity-runtime', () => ({
  detectAgyCliExecutablePath: launcher.detect,
  prepareLaunchContext: launcher.prepare,
  openAppConversation: launcher.openApp,
  startFromContext: launcher.start,
}));
vi.mock('@/modules/config/ipc/manager', () => ({
  ConfigManager: { getCachedConfig: launcher.config },
}));

const sessionId = 'ade9db92-8a4e-4f7b-997c-672bd7815db1';

function cliSession(workspacePath: string): SessionActivityRow {
  return {
    ref: { storage: 'cli', id: sessionId },
    client: 'cli',
    title: 'CLI fixture',
    workspacePath,
    workspaceName: null,
    account: null,
    accountSource: null,
    updatedAt: 0,
    status: 'finished',
    currentAction: null,
    context: null,
    activeSubagents: null,
    openAction: 'resume-cli',
  };
}

it('passes the conversation ID to Antigravity App and keeps the IDE workspace action separate', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'agm-open-shared-'));
  const row: SessionActivityRow = {
    ...cliSession(workspace),
    ref: { storage: 'desktop', id: sessionId },
    client: 'app-or-ide',
    openAction: 'open-workspace',
  };
  const appContext = { target: 'classic' };
  const ideContext = { target: 'ide' };
  launcher.prepare.mockResolvedValueOnce(appContext).mockResolvedValueOnce(ideContext);
  try {
    await openActivitySession(row, 'app');
    await openActivitySession(row, 'ide');
    expect(launcher.prepare.mock.calls).toEqual([
      ['classic', { projectPath: workspace }],
      ['ide', { projectPath: workspace }],
    ]);
    if (process.platform === 'win32') {
      expect(launcher.openApp).toHaveBeenCalledExactlyOnceWith(appContext, row.ref.id);
      expect(launcher.start.mock.calls).toEqual([[ideContext]]);
    } else {
      expect(launcher.openApp).not.toHaveBeenCalled();
      expect(launcher.start.mock.calls).toEqual([[appContext], [ideContext]]);
    }
  } finally {
    await rmdir(workspace);
  }
});

describe.runIf(process.platform === 'win32')('opening a CLI session on Windows', () => {
  it('uses a visible new console and rejects a failed launch', async () => {
    const workspace = await mkdtemp(join(tmpdir(), "agm-terminal-'"));
    try {
      launcher.config.mockReturnValue({ antigravity_cli_executable: process.execPath });
      launcher.run.mockImplementationOnce((_file, _args, _options, done) => done(null));
      await openActivitySession(cliSession(workspace));
      expect(launcher.detect).toHaveBeenCalledWith({ configuredPath: process.execPath });
      const [file, args, options] = launcher.run.mock.calls[0];
      const launchCommand = Buffer.from(args[3], 'base64').toString('utf16le');
      expect(file).toMatch(/powershell\.exe$/i);
      expect(options).toMatchObject({ cwd: workspace, windowsHide: true });
      expect(launchCommand).toContain(
        `Start-Process -FilePath ([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${Buffer.from(process.execPath, 'utf16le').toString('base64')}')))`,
      );
      expect(launchCommand).toContain('-WindowStyle Normal -ErrorAction Stop');
      expect(launchCommand).toContain(Buffer.from(workspace, 'utf16le').toString('base64'));
      expect(launchCommand).toContain(
        `-ArgumentList @('--conversation', ([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${Buffer.from(sessionId, 'utf16le').toString('base64')}'))))`,
      );
      expect(launcher.spawn).not.toHaveBeenCalled();

      launcher.run.mockImplementationOnce((_file, _args, _options, done) =>
        done(new Error('Fixture launch failed')),
      );
      await expect(openActivitySession(cliSession(workspace))).rejects.toThrow(
        'Windows could not open a new terminal',
      );
    } finally {
      await rmdir(workspace);
    }
  });
});
