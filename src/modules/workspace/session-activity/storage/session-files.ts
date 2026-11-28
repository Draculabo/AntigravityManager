import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { SessionActivityRefSchema } from '../contracts';
import { readConversationDatabase } from './conversation-database';

const mib = 1024 * 1024;

export function inspectFile(path: string, maxBytes: number): 'missing' | 'usable' | 'unusable' {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) {
    return 'missing';
  }
  if (!stat.isFile() || stat.size > maxBytes) {
    return 'unusable';
  }
  try {
    return relative(path, realpathSync(path)) === '' ? 'usable' : 'unusable';
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
      ? 'missing'
      : 'unusable';
  }
}

export function acceptsSession(root: string, id: string): boolean {
  return isAbsolute(root) && SessionActivityRefSchema.shape.id.safeParse(id).success;
}

export function acceptsDatabase(root: string, id: string): boolean {
  const path = join(root, 'conversations', `${id}.db`);
  return (
    [path, `${path}-wal`, `${path}-journal`].every(
      (file) => inspectFile(file, 64 * mib) !== 'unusable',
    ) && inspectFile(`${path}-shm`, mib) !== 'unusable'
  );
}

export function readSessionDatabase(root: string, id: string) {
  if (!acceptsSession(root, id)) {
    return null;
  }
  return acceptsDatabase(root, id) ? readConversationDatabase(root, id) : null;
}
