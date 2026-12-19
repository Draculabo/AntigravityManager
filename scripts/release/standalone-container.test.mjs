import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const dockerfile = await readFile(
  new URL('../../docker/standalone-core/Dockerfile', import.meta.url),
  'utf8',
);
const entrypoint = await readFile(
  new URL('../../docker/standalone-core/entrypoint.sh', import.meta.url),
  'utf8',
);

test('standalone container is pinned to the prepared runtime and drains on SIGTERM', () => {
  assert.match(dockerfile, /dist\/\.runtime\/linux-\$\{RUNTIME_ARCH\}\/standalone/u);
  assert.match(dockerfile, /STOPSIGNAL SIGTERM/u);
  assert.match(dockerfile, /VOLUME \["\/var\/lib\/antigravity-manager"\]/u);
  assert.match(entrypoint, /service stop/u);
  assert.match(entrypoint, /trap finish INT TERM/u);
  assert.match(entrypoint, /service status/u);
});

for (const expected of [0, 7]) {
  test(
    `SIGTERM returns the drained Core exit status ${expected}`,
    { skip: process.platform === 'win32', timeout: 15000 },
    async (t) => {
      const root = await mkdtemp(path.join(tmpdir(), 'agm-container-'));
      t.after(() => rm(root, { recursive: true, force: true }));
      for (const dir of ['node', 'core', 'cli']) {
        await mkdir(path.join(root, dir));
      }
      await symlink(process.execPath, path.join(root, 'node/node'));
      await writeFile(
        path.join(root, 'core/main.cjs'),
        `require('node:fs').writeFileSync('pid', String(process.pid));
         process.on('SIGTERM', () => process.exit(${expected}));
         setInterval(() => {}, 1000);
         console.log('ready');`,
      );
      await writeFile(
        path.join(root, 'cli/main.cjs'),
        `require('node:assert/strict').deepEqual(process.argv.slice(2), ['service', 'stop']);
         process.kill(Number(require('node:fs').readFileSync('pid', 'utf8')), 'SIGTERM');`,
      );
      const child = spawn(
        '/bin/sh',
        ['-c', entrypoint.replace('/opt/antigravity-manager', '$PWD')],
        {
          cwd: root,
          detached: true,
          stdio: ['ignore', 'pipe', 'inherit'],
        },
      );
      const closed = once(child, 'close');
      t.after(async () => {
        if (child.exitCode === null && child.signalCode === null && child.pid) {
          process.kill(-child.pid, 'SIGKILL');
        }
        await closed;
      });
      const [output] = await Promise.race([once(child.stdout, 'data'), closed]);
      assert.equal(String(output).trim(), 'ready');
      child.kill('SIGTERM');
      assert.deepEqual(await closed, [expected, null]);
    },
  );
}
