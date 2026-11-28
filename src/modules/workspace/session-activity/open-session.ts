import { execFile, spawn } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import {
  detectAgyCliExecutablePath,
  openAppConversation,
  prepareLaunchContext,
  startFromContext,
} from '@/modules/antigravity-runtime';
import { ConfigManager } from '@/modules/config/ipc/manager';
import type { SessionActivityRow, SessionActivityWorkspaceClient } from './contracts';

function terminalInPath(commands: readonly string[]): string | null {
  for (const command of commands) {
    for (const directory of (process.env.PATH ?? '').split(delimiter)) {
      if (isAbsolute(directory)) {
        const candidate = join(directory, command);
        if (existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

function terminalExecutable(): string | null {
  if (process.platform === 'win32') {
    const powershell = join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    return existsSync(powershell) ? powershell : null;
  }
  if (process.platform === 'darwin') {
    return '/usr/bin/osascript';
  }
  return terminalInPath(['xdg-terminal-exec', 'x-terminal-emulator', 'konsole', 'xterm']);
}

function findAgy(): string | null {
  const configured = ConfigManager.getCachedConfig()?.antigravity_cli_executable?.trim();
  const executable = detectAgyCliExecutablePath({
    configuredPath: configured && isAbsolute(configured) ? configured : undefined,
  });
  return executable && isAbsolute(executable) ? executable : null;
}

export function canResumeCliSession(): boolean {
  return Boolean(findAgy() && terminalExecutable());
}

function spawnTerminal(executable: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function shellArgument(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function encodePowerShell(value: string): string {
  return Buffer.from(value, 'utf16le').toString('base64');
}

function powerShellValue(value: string): string {
  return `[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encodePowerShell(value)}'))`;
}

function openWindowsConsole(terminal: string, agy: string, id: string, workspace: string) {
  const launcher = encodePowerShell(
    `Start-Process -FilePath (${powerShellValue(agy)}) ` +
      `-ArgumentList @('--conversation', (${powerShellValue(id)})) ` +
      `-WorkingDirectory (${powerShellValue(workspace)}) -WindowStyle Normal -ErrorAction Stop`,
  );
  return new Promise<void>((resolve, reject) => {
    execFile(
      terminal,
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', launcher],
      { cwd: workspace, windowsHide: true },
      (error) => {
        if (error) {
          reject(new Error('Windows could not open a new terminal for Antigravity CLI.'));
        } else {
          resolve();
        }
      },
    );
  });
}

async function resumeInTerminal(id: string, workspace: string): Promise<void> {
  const agy = findAgy();
  const terminal = terminalExecutable();
  if (!agy || !terminal) {
    throw new Error('Antigravity CLI or a supported terminal is unavailable.');
  }
  await access(agy, constants.X_OK);
  await access(terminal, constants.X_OK);

  if (process.platform === 'win32') {
    await openWindowsConsole(terminal, agy, id, workspace);
    return;
  }
  if (process.platform === 'darwin') {
    const command = `cd ${shellArgument(workspace)} && ${shellArgument(agy)} --conversation ${shellArgument(id)}`;
    await spawnTerminal(
      terminal,
      [
        '-e',
        `tell application "Terminal" to do script ${JSON.stringify(command)}`,
        '-e',
        'tell application "Terminal" to activate',
      ],
      workspace,
    );
    return;
  }
  const prefix = terminal.endsWith('/xdg-terminal-exec') ? [] : ['-e'];
  await spawnTerminal(terminal, [...prefix, agy, '--conversation', id], workspace);
}

export async function openActivitySession(
  row: SessionActivityRow,
  workspaceClient?: SessionActivityWorkspaceClient,
): Promise<void> {
  const workspace = row.workspacePath;
  if (
    !row.openAction ||
    !workspace ||
    !isAbsolute(workspace) ||
    !(await stat(workspace)).isDirectory()
  ) {
    throw new Error('The observed session does not have an available local workspace.');
  }
  if (row.openAction === 'resume-cli') {
    await resumeInTerminal(row.ref.id, workspace);
    return;
  }
  const target = (workspaceClient ?? row.client) === 'app' ? 'classic' : 'ide';
  const launch = await prepareLaunchContext(target, { projectPath: workspace });
  if (target === 'classic' && process.platform === 'win32') {
    await openAppConversation(launch, row.ref.id);
    return;
  }
  await startFromContext(launch);
}
