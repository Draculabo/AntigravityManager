import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'vite';

const moduleName = 'virtual:session-activity-recorder';
const resolved = '\0' + moduleName;
const entry = fileURLToPath(
  new URL('./src/modules/workspace/session-activity/recorder/main.ts', import.meta.url),
);
const require = createRequire(import.meta.url);

export function sessionActivityRecorder(): Plugin {
  return {
    name: 'session-activity-recorder-source',
    resolveId(id) {
      if (id === moduleName) {
        return resolved;
      }
    },
    async load(id) {
      if (id !== resolved) {
        return;
      }
      this.addWatchFile(entry);

      if (process.env.AGM_SMOKE_BUILD === '1') {
        return 'export default ' + JSON.stringify('');
      }
      const result = await build({
        configFile: false,
        publicDir: false,
        logLevel: 'warn',
        build: {
          target: 'node22',
          write: false,
          minify: true,
          rollupOptions: {
            input: entry,
            external: (name) => name.startsWith('node:'),
            output: { format: 'es', inlineDynamicImports: true },
          },
        },
      });
      if (Array.isArray(result) || !('output' in result)) {
        throw new Error('Expected one session activity recorder bundle');
      }
      const [chunk, extra] = result.output;
      if (
        !chunk ||
        chunk.type !== 'chunk' ||
        extra ||
        chunk.imports.some((name) => !name.startsWith('node:'))
      ) {
        throw new Error('Expected a self-contained session activity recorder');
      }
      for (const dependency of chunk.moduleIds) {
        if (!dependency.includes('node_modules')) {
          this.addWatchFile(dependency);
        }
      }
      const license = readFileSync(
        join(dirname(require.resolve('zod/package.json')), 'LICENSE'),
        'utf8',
      );
      return (
        'export default ' + JSON.stringify('/*!\n' + license.trimEnd() + '\n*/\n' + chunk.code)
      );
    },
  };
}
