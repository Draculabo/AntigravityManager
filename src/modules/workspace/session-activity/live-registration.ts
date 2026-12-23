import { app } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyEdits, findNodeAtLocation, modify, parseTree } from 'jsonc-parser';
import recorderSource from 'virtual:session-activity-recorder';
import { logger } from '@/shared/logging/logger';
import { getStandaloneRuntimePaths } from '@/shared/packaging/standalone-runtime-layout';
import { writeFileAtomic } from '@/shared/persistence/atomic-json-file';
import { isMissingLivePath, liveSpool, requireLiveDirectory } from './live-directory';

const hookName = 'antigravity-manager-session-activity';
const maxConfigBytes = 1024 * 1024;
const recorderName = 'record-session-activity.mjs';

function readRegularFile(file: string): { content: string; mode: number } | null {
  try {
    const expected = fs.lstatSync(file);
    if (!expected.isFile() || expected.size > maxConfigBytes) {
      throw new Error('Session activity configuration is not a bounded regular file');
    }
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const actual = fs.fstatSync(fd);
      if (!actual.isFile() || actual.ino !== expected.ino || actual.dev !== expected.dev) {
        throw new Error('Session activity configuration changed before reading');
      }
      const bytes = Buffer.alloc(maxConfigBytes + 1);
      const length = fs.readSync(fd, bytes);
      if (length > maxConfigBytes) {
        throw new Error('Session activity configuration is too large');
      }
      return { content: bytes.toString('utf8', 0, length), mode: actual.mode & 0o777 };
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    if (isMissingLivePath(error)) {
      return null;
    }
    throw error;
  }
}

async function replaceIfUnchanged(
  file: string,
  original: string | undefined,
  replacement: string,
  mode: number,
) {
  await writeFileAtomic(file, replacement, {
    mode,
    beforeCommit() {
      requireLiveDirectory(path.dirname(file), 'existing');
      if (readRegularFile(file)?.content !== original) {
        throw new Error('Session activity configuration changed before replacement');
      }
    },
  });
}

async function addEntry(
  file: string,
  key: string,
  value: object,
  upgrade?: { key: string; value: object },
) {
  requireLiveDirectory(path.dirname(file), 'create');
  const current = readRegularFile(file);
  const source = current?.content ?? '{}\n';
  const bom = source.charCodeAt(0) === 0xfeff ? '\uFEFF' : '';
  const document = source.slice(bom.length);
  const errors: Parameters<typeof parseTree>[1] = [];
  const tree = parseTree(document, errors, { allowTrailingComma: true });
  if (errors.length || tree?.type !== 'object') {
    throw new Error('Session activity configuration has an unrecognized format');
  }
  const existing = findNodeAtLocation(tree, [key]);
  const entryPath = existing && upgrade ? [key, upgrade.key] : [key];
  if (existing && (existing.type !== 'object' || findNodeAtLocation(tree, entryPath))) {
    return;
  }
  const updated = applyEdits(
    document,
    modify(document, entryPath, existing && upgrade ? upgrade.value : value, {
      formattingOptions: {
        insertSpaces: true,
        tabSize: 2,
        eol: document.includes('\r\n') ? '\r\n' : '\n',
      },
    }),
  );
  await replaceIfUnchanged(file, current?.content, bom + updated, current?.mode ?? 0o600);
}

export function buildLiveCommand(platform: NodeJS.Platform, args: readonly string[]): string {
  if (args.some((value) => Array.from(value).some((character) => character.charCodeAt(0) < 32))) {
    throw new Error('Session activity command contains a control character');
  }
  if (platform === 'win32') {
    if (args.some((value) => ['%', '!', '"'].some((character) => value.includes(character)))) {
      throw new Error('Session activity command cannot safely quote this Windows path');
    }
    // Prefixing with @ keeps cmd.exe from stripping part of the quoted executable path.
    return '@' + args.map((value) => `"${value}"`).join(' ');
  }
  return args.map((value) => `'${value.replaceAll("'", "'\"'\"'")}'`).join(' ');
}

interface LiveRegistrationOptions {
  home: string;
  spool: string;
  nodeExecutable: string;
  recorderSource: string;
  platform?: NodeJS.Platform;
  onFailure?: (source: 'hooks' | 'statusline', error: unknown) => void;
}

export async function registerLiveSessionActivity(options: LiveRegistrationOptions): Promise<void> {
  if (!options.recorderSource.trim()) {
    return;
  }
  const {
    home,
    spool,
    nodeExecutable,
    recorderSource,
    platform = process.platform,
    onFailure,
  } = options;
  requireLiveDirectory(spool, 'create');
  const recorder = path.join(spool, recorderName);
  const initialRecorder = readRegularFile(recorder);
  if (initialRecorder?.content !== recorderSource) {
    await replaceIfUnchanged(recorder, initialRecorder?.content, recorderSource, 0o600);
  }
  const command = (event: string) =>
    buildLiveCommand(platform, [nodeExecutable, recorder, event, spool]);
  const hook = (event: string) => ({ type: 'command', command: command(event), timeout: 5 });
  const gemini = path.join(home, '.gemini');
  const preToolUse = [{ matcher: '*', hooks: [hook('PreToolUse')] }];
  const hooks = addEntry(
    path.join(gemini, 'config', 'hooks.json'),
    hookName,
    {
      SessionStart: [hook('SessionStart')],
      PreInvocation: [hook('PreInvocation')],
      PreToolUse: preToolUse,
      PostToolUse: [{ matcher: '*', hooks: [hook('PostToolUse')] }],
      Stop: [hook('Stop')],
    },
    { key: 'PreToolUse', value: preToolUse },
  ).catch((error) => onFailure?.('hooks', error));
  const cli = path.join(gemini, 'antigravity-cli');
  const statusLine = Promise.resolve()
    .then(async () => {
      requireLiveDirectory(cli, 'existing');
      await addEntry(path.join(cli, 'settings.json'), 'statusLine', {
        type: 'command',
        command: command('statusLine'),
        stack_with_default: true,
      });
    })
    .catch((error) => {
      if (!isMissingLivePath(error)) {
        onFailure?.('statusline', error);
      }
    });
  await Promise.all([hooks, statusLine]);
}

function fileIsExecutable(candidate: string): boolean {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveNodeExecutable(): string | undefined {
  if (app.isPackaged) {
    const packagedNode = getStandaloneRuntimePaths(process.resourcesPath).nodeExecutable;
    if (fileIsExecutable(packagedNode)) {
      return packagedNode;
    }
  }
  const executable = process.platform === 'win32' ? 'node.exe' : 'node';
  return process.env.PATH?.split(path.delimiter)
    .map((entry) => {
      const directory = entry.trim();
      if (directory.length >= 2 && directory.startsWith('"') && directory.endsWith('"')) {
        return directory.slice(1, -1);
      }
      return directory;
    })
    .filter((directory) => path.isAbsolute(directory))
    .map((directory) => path.join(directory, executable))
    .find(fileIsExecutable);
}

function warn(source: 'setup' | 'hooks' | 'statusline', error: unknown) {
  logger.warn('[Session Activity] Live observations unavailable', {
    source,
    reason:
      error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'unsupported-state',
  });
}

let livePreparation: Promise<void> | undefined;

export async function prepareSessionActivityLiveSources(): Promise<void> {
  livePreparation ??= Promise.resolve()
    .then(async () => {
      const home = fs.realpathSync(os.homedir());
      try {
        requireLiveDirectory(path.join(home, '.gemini'), 'existing');
      } catch (error) {
        if (isMissingLivePath(error)) {
          return;
        }
        throw error;
      }
      const nodeExecutable = resolveNodeExecutable();
      if (!nodeExecutable) {
        warn('setup', new Error('Node runtime unavailable'));
        return;
      }
      await registerLiveSessionActivity({
        home,
        spool: liveSpool(),
        nodeExecutable,
        recorderSource,
        onFailure: warn,
      });
    })
    .catch((error) => warn('setup', error));
  await livePreparation;
}
