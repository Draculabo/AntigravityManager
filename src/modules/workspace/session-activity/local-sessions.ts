import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize } from 'node:path';
import { z } from 'zod';
import { redactDiagnosticText } from '@/shared/observability/sentryPrivacy';
import { SessionActivityRefSchema, type SessionActivityStorage } from './contracts';
import { readUserRequest } from './storage/transcript-envelope';

const roots = {
  desktop: 'antigravity',
  ide: 'antigravity-ide',
  cli: 'antigravity-cli',
} satisfies Record<SessionActivityStorage, string>;

const promptSchema = z.object({ type: z.literal('USER_INPUT'), content: z.string() });
const pathUriSchema = z.object({
  workspaceRoot: z.string().optional(),
  workspacePath: z.string().optional(),
  workspace_path: z.string().optional(),
});

export interface ActivityWorkspace {
  name: string;
  projectPath: string;
  userDataDir: string;
}

export interface ActivityRoot {
  storage: SessionActivityStorage;
  dataDir: string;
  workspacePath: string | null;
}

export interface LocalActivitySession extends ActivityRoot {
  id: string;
  updatedAt: number;
  transcriptPath: string | null;
  transcriptUpdatedAt: number | null;
}

async function directory(path: string): Promise<string | null> {
  try {
    const resolved = await realpath(path);
    return (await lstat(resolved)).isDirectory() ? resolved : null;
  } catch (error) {
    if (isUnavailable(error)) {
      return null;
    }
    throw error;
  }
}

function isUnavailable(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' ||
      error.code === 'ENOTDIR' ||
      error.code === 'EACCES' ||
      error.code === 'EPERM' ||
      error.code === 'EBUSY')
  );
}

async function directChild(path: string, isDirectory = false) {
  try {
    const info = await lstat(path);
    if (isDirectory ? info.isDirectory() : info.isFile()) {
      return info;
    }
    return null;
  } catch (error) {
    if (isUnavailable(error)) {
      return null;
    }
    throw error;
  }
}

function pathKey(value: string): string {
  const normalized = normalize(value);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function workspaceForPath(
  path: string | null,
  workspaces: readonly ActivityWorkspace[],
): ActivityWorkspace | undefined {
  if (path === null) {
    return undefined;
  }
  const key = pathKey(path);
  return workspaces.find((workspace) => pathKey(workspace.projectPath) === key);
}

export async function findActivityRoots(
  home: string,
  workspaces: readonly ActivityWorkspace[],
): Promise<ActivityRoot[]> {
  const homes = [
    { home, workspacePath: null },
    ...workspaces.map((workspace) => ({
      home: join(workspace.userDataDir, 'home'),
      workspacePath: workspace.projectPath,
    })),
  ];

  const candidates = await Promise.all(
    homes.flatMap(({ home, workspacePath }) =>
      Object.entries(roots).map(async ([key, name]) => {
        const storage = SessionActivityRefSchema.shape.storage.parse(key);
        const dataDir = await directory(join(home, '.gemini', name));
        return dataDir ? { storage, dataDir, workspacePath } : null;
      }),
    ),
  );
  const unique = new Map<string, ActivityRoot>();
  for (const candidate of candidates) {
    if (candidate && !unique.has(pathKey(candidate.dataDir))) {
      unique.set(pathKey(candidate.dataDir), candidate);
    }
  }
  return [...unique.values()];
}

async function findTranscripts(root: ActivityRoot, id: string) {
  let path = root.dataDir;
  for (const component of ['brain', id, '.system_generated', 'logs']) {
    path = join(path, component);
    if (!(await directChild(path, true))) {
      return [];
    }
  }
  const transcriptPaths = ['transcript.jsonl', 'transcript_full.jsonl'].map((name) =>
    join(path, name),
  );
  const entries = await Promise.all(
    transcriptPaths.map(async (transcriptPath) => ({
      transcriptPath,
      info: await directChild(transcriptPath),
    })),
  );
  const transcripts = entries.flatMap(({ transcriptPath, info }) =>
    info && info.size > 0 ? [{ transcriptPath, updatedAt: Math.floor(info.mtimeMs) }] : [],
  );
  return transcripts.sort((left, right) => right.updatedAt - left.updatedAt);
}

async function cliDatabaseUpdatedAt(root: ActivityRoot, id: string) {
  if (root.storage !== 'cli') {
    return 0;
  }
  const conversations = join(root.dataDir, 'conversations');
  if (!(await directChild(conversations, true))) {
    return 0;
  }
  const filename = join(conversations, `${id}.db`);
  const database = await directChild(filename);
  if (!database?.size) {
    return 0;
  }
  const wal = await directChild(`${filename}-wal`);
  // A read-only connection can create an empty WAL. Only data frames indicate activity.
  const walTime = wal && wal.size > 32 ? wal.mtimeMs : 0;
  return Math.floor(Math.max(database.mtimeMs, walTime));
}

export async function findLocalActivitySession(
  root: ActivityRoot,
  id: string,
): Promise<LocalActivitySession | null> {
  if (!SessionActivityRefSchema.shape.id.safeParse(id).success) {
    return null;
  }
  const [[transcript], databaseUpdatedAt] = await Promise.all([
    findTranscripts(root, id),
    cliDatabaseUpdatedAt(root, id),
  ]);
  if (!transcript && !databaseUpdatedAt) {
    return null;
  }
  return {
    ...root,
    id,
    transcriptPath: transcript?.transcriptPath ?? null,
    transcriptUpdatedAt: transcript?.updatedAt ?? null,
    updatedAt: Math.max(transcript?.updatedAt ?? 0, databaseUpdatedAt),
  };
}

async function readActivityDirectory(path: string) {
  if (!(await directChild(path, true))) {
    return [];
  }
  try {
    return await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (isUnavailable(error)) {
      return [];
    }
    throw error;
  }
}

export async function listLocalActivityDatabases(roots: ActivityRoot[], from: number) {
  const candidates: { root: ActivityRoot; id: string; updatedAt: number }[] = [];
  for (const root of roots) {
    const directory = join(root.dataDir, 'conversations');
    const files = await readActivityDirectory(directory);
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.db')) {
        continue;
      }
      const id = file.name.slice(0, -3);
      if (!SessionActivityRefSchema.shape.id.safeParse(id).success) {
        continue;
      }
      const database = await directChild(join(directory, file.name));
      const wal = await directChild(join(directory, `${file.name}-wal`));
      const updatedAt = Math.max(database?.mtimeMs ?? 0, wal && wal.size > 32 ? wal.mtimeMs : 0);
      if (database?.size && updatedAt >= from) {
        candidates.push({ root, id, updatedAt });
      }
    }
  }
  return candidates.sort((left, right) => right.updatedAt - left.updatedAt);
}

export async function listLocalActivitySessions(roots: ActivityRoot[]) {
  const sessions: LocalActivitySession[] = [];
  for (const root of roots) {
    const [brain, databases] = await Promise.all([
      readActivityDirectory(join(root.dataDir, 'brain')),
      root.storage === 'cli' ? readActivityDirectory(join(root.dataDir, 'conversations')) : [],
    ]);
    const ids = [
      ...new Set([
        ...brain.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
        ...databases
          .filter((entry) => entry.isFile() && entry.name.endsWith('.db'))
          .map((entry) => entry.name.slice(0, -3)),
      ]),
    ];
    for (let offset = 0; offset < ids.length; offset += 24) {
      const group = await Promise.all(
        ids.slice(offset, offset + 24).map((id) => findLocalActivitySession(root, id)),
      );
      sessions.push(...group.filter((session) => session !== null));
    }
  }
  return sessions;
}

async function readPrefix(file: string, maximum: number): Promise<string> {
  if (!(await directChild(file))) {
    return '';
  }
  try {
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(maximum);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return buffer.toString('utf8', 0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (isUnavailable(error)) {
      return '';
    }
    throw error;
  }
}

function jsonValue(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

function titleText(value: string): string | null {
  const firstLine = readUserRequest(value, 'title-prefix')?.split('\n', 1)[0]?.trim() ?? '';
  return redactDiagnosticText(firstLine).slice(0, 160) || null;
}

function titleFromPrompt(value: unknown) {
  const prompt = promptSchema.safeParse(value);
  return prompt.success ? titleText(prompt.data.content) : null;
}

const transcriptPrefixBytes = 32 * 1024;

function annotationTitle(annotation: string): string | null {
  const field = 'title:';
  const lineBreaks = '\r\n\u2028\u2029';
  for (
    let offset = annotation.indexOf(field);
    offset !== -1;
    offset = annotation.indexOf(field, offset + field.length)
  ) {
    if (offset > 0 && !lineBreaks.includes(annotation.charAt(offset - 1))) {
      continue;
    }
    const quoted = annotation.slice(offset + field.length).trimStart();
    if (!quoted.startsWith('"')) {
      continue;
    }
    for (let cursor = 1; cursor < quoted.length; cursor += 1) {
      if (quoted[cursor] === '\\') {
        cursor += 1;
        if (lineBreaks.includes(quoted.charAt(cursor))) {
          break;
        }
      } else if (quoted[cursor] === '"') {
        const parsed = z.string().safeParse(jsonValue(quoted.slice(0, cursor + 1)));
        return parsed.success ? titleText(parsed.data) : null;
      }
    }
  }
  return null;
}

export async function readLocalActivityPromptTitle(root: ActivityRoot, id: string) {
  for (const { transcriptPath } of await findTranscripts(root, id)) {
    const transcript = await readPrefix(transcriptPath, transcriptPrefixBytes);
    for (const line of transcript.split('\n')) {
      const title = titleFromPrompt(jsonValue(line));
      if (title) {
        return title;
      }
    }
  }
  return null;
}

export async function readLocalActivityMetadata(session: LocalActivitySession) {
  const annotationDir = join(session.dataDir, 'annotations');
  const annotation = (await directChild(annotationDir, true))
    ? await readPrefix(join(annotationDir, `${session.id}.pbtxt`), 4096)
    : '';
  const transcript = session.transcriptPath
    ? await readPrefix(session.transcriptPath, transcriptPrefixBytes)
    : '';
  let promptTitle: string | null = null;
  let workspacePath = session.workspacePath;
  for (const line of transcript.split('\n')) {
    const value = jsonValue(line);
    promptTitle ??= titleFromPrompt(value);
    if (!workspacePath) {
      const workspace = pathUriSchema.safeParse(value);
      if (workspace.success) {
        const candidate =
          workspace.data.workspacePath ??
          workspace.data.workspaceRoot ??
          workspace.data.workspace_path;
        if (candidate && isAbsolute(candidate)) {
          workspacePath = candidate;
        }
      }
    }
  }
  return {
    title:
      annotationTitle(annotation) ??
      promptTitle ??
      (workspacePath ? basename(workspacePath) : session.id.slice(0, 8)),
    workspacePath,
  };
}
