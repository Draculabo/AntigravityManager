import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export function liveSpool(): string {
  return path.join(app.getPath('userData'), 'session-activity', 'live');
}

type DirectoryPolicy = 'existing' | 'create';

export function requireLiveDirectory(directory: string, policy: DirectoryPolicy): void {
  if (!path.isAbsolute(directory)) {
    throw new Error('Session activity directory must be absolute');
  }
  const parent = path.dirname(directory);
  if (parent !== directory) {
    requireLiveDirectory(parent, policy);
  }
  try {
    const item = fs.lstatSync(directory);
    if (!item.isDirectory()) {
      throw new Error('Session activity requires a regular directory');
    }
  } catch (error) {
    if (policy !== 'create' || !isMissingLivePath(error)) {
      throw error;
    }
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
    } catch (creationError) {
      if (
        !(creationError instanceof Error) ||
        !('code' in creationError) ||
        creationError.code !== 'EEXIST' ||
        !fs.lstatSync(directory).isDirectory()
      ) {
        throw creationError;
      }
    }
  }
}

export function isMissingLivePath(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
