import path from 'node:path';
import { check, getFileInfo, resolveConfig } from 'prettier';
import { readStagedGit } from './staged-index.mjs';

async function checkStagedFormat(cwd) {
  const entries = readStagedGit(
    ['diff', '--cached', '--raw', '--no-renames', '--diff-filter=ACMT', '-z'],
    cwd,
  ).split('\0');
  const ignorePath = ['.gitignore', '.prettierignore'].map((file) => path.join(cwd, file));
  let checked = 0;
  let failed = false;
  // Raw diff records pair the modes with a path. Only regular files have formattable blobs.
  for (let offset = 0; offset + 1 < entries.length; offset += 2) {
    const [, mode] = entries[offset].split(' ');
    if (mode !== '100644' && mode !== '100755') {
      continue;
    }
    const file = entries[offset + 1];
    const filepath = path.resolve(cwd, file);
    const { ignored, inferredParser } = await getFileInfo(filepath, { ignorePath });
    if (ignored || !inferredParser) {
      continue;
    }
    const options = await resolveConfig(filepath, { editorconfig: true });
    const content = readStagedGit(['show', `:0:${file}`], cwd);
    checked += 1;
    if (!(await check(content, { ...options, filepath }))) {
      console.error(`Prettier reported a formatting issue in ${JSON.stringify(file)}.`);
      failed = true;
    }
  }
  if (failed) {
    console.error('Format the reported files, then stage the intended changes again.');
    return 1;
  }
  console.log(`Staged Prettier check passed (${checked} files checked).`);
  return 0;
}

try {
  process.exitCode = await checkStagedFormat(process.cwd());
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
