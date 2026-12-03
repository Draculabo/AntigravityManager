import { spawnSync } from 'node:child_process';

export function readStagedGit(args, cwd) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Cannot read staged files: ${result.stderr.trim()}`);
  }
  return result.stdout;
}
