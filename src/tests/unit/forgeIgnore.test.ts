import { describe, expect, it } from 'vitest';
import { shouldIgnorePackagePath } from '@/shared/packaging/forgeIgnore';

describe('Forge package ignore policy', () => {
  it('keeps runtime roots required by the packaged app', () => {
    expect(shouldIgnorePackagePath('/.vite/build/main.js')).toBe(false);
    expect(shouldIgnorePackagePath('/.vite/renderer/main_window/assets/index.js')).toBe(false);
    expect(shouldIgnorePackagePath('/node_modules/better-sqlite3/package.json')).toBe(false);
    expect(shouldIgnorePackagePath('/package.json')).toBe(false);
    expect(shouldIgnorePackagePath('/images/icon.ico')).toBe(false);
    expect(shouldIgnorePackagePath('/.vite/renderer/main_window/index.html')).toBe(false);
    expect(shouldIgnorePackagePath('/node_modules/zod/dist/index.js')).toBe(false);
  });

  it.each([
    '/dist',
    '/dist/index.html',
    '/dist/core/main.cjs',
    '/dist/assets/old.js',
    '/dist/live-acceptance-openclaw/node_modules/@opentelemetry/semantic-conventions',
    'dist\\arbitrary-local-fixture\\state.db',
  ])('excludes local build and acceptance output %s from the desktop archive', (entry) => {
    expect(shouldIgnorePackagePath(entry)).toBe(true);
  });

  it('excludes production sourcemaps from the shipped app', () => {
    expect(shouldIgnorePackagePath('/.vite/build/main.js.map')).toBe(true);
    expect(shouldIgnorePackagePath('/.vite/build/preload.js.map')).toBe(true);
    expect(shouldIgnorePackagePath('/.vite/renderer/main_window/assets/index.js.map')).toBe(true);
  });

  it('excludes dependency TypeScript declarations while preserving runtime files', () => {
    const dependencyPaths = [
      '/node_modules/@opentelemetry/semantic-conventions/build/src/index.d.ts',
      '/node_modules/zod/index.d.mts',
      '/node_modules/zod/index.d.cts',
      '/node_modules/zod/index.js',
      '/node_modules/zod/index.cjs',
      '/node_modules/zod/LICENSE',
    ];
    expect(dependencyPaths.map(shouldIgnorePackagePath)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('prunes renderer and build-time packages from packaged node_modules', () => {
    expect(shouldIgnorePackagePath('/node_modules/lucide-react/dist/cjs/lucide-react.js')).toBe(
      true,
    );
    expect(shouldIgnorePackagePath('/node_modules/@icons-pack/react-simple-icons/index.mjs')).toBe(
      true,
    );
    expect(shouldIgnorePackagePath('/node_modules/react-dom/client.js')).toBe(true);
    expect(
      shouldIgnorePackagePath('/node_modules/@tanstack/react-router-devtools/dist/index.js'),
    ).toBe(true);
    expect(shouldIgnorePackagePath('/node_modules/@esbuild/win32-x64/esbuild.exe')).toBe(true);
    expect(shouldIgnorePackagePath('/node_modules/rollup/dist/bin/rollup')).toBe(true);
  });

  it('keeps main-process runtime packages in packaged node_modules', () => {
    expect(
      shouldIgnorePackagePath('/node_modules/better-sqlite3/build/Release/better_sqlite3.node'),
    ).toBe(false);
    expect(
      shouldIgnorePackagePath(
        '/node_modules/@napi-rs/keyring-win32-x64-msvc/keyring.win32-x64-msvc.node',
      ),
    ).toBe(false);
    expect(shouldIgnorePackagePath('/node_modules/@opentelemetry/sdk-node/build/src/sdk.js')).toBe(
      false,
    );
    expect(shouldIgnorePackagePath('/node_modules/@nestjs/core/index.js')).toBe(false);
    expect(shouldIgnorePackagePath('/node_modules/zod/index.cjs')).toBe(false);
  });

  it('blocks workspace-only folders from entering app.asar', () => {
    expect(shouldIgnorePackagePath('/node_modules/.vite/deps/chunk.js')).toBe(true);
    expect(shouldIgnorePackagePath('node_modules\\.vite\\deps\\chunk.js')).toBe(true);
    expect(shouldIgnorePackagePath('/node_modules/.cache/build/index.js')).toBe(true);
    expect(shouldIgnorePackagePath('/dist/.runtime/win32-x64/standalone/node/node.exe')).toBe(true);
    expect(shouldIgnorePackagePath('/.codex/skills/example/SKILL.md')).toBe(true);
    expect(shouldIgnorePackagePath('/.agents/skills/example/SKILL.md')).toBe(true);
    expect(shouldIgnorePackagePath('/playwright-report/index.html')).toBe(true);
    expect(shouldIgnorePackagePath('/test-results/report.json')).toBe(true);
    expect(shouldIgnorePackagePath('/src/main.ts')).toBe(true);
  });

  it('keeps the process query loader and its platform binaries', () => {
    const runtimePaths = [
      '/node_modules/@draculabo/sysinfo-process-enhanced/index.js',
      '/node_modules/@draculabo/sysinfo-process-enhanced/lib/query.cjs',
      '/node_modules/@draculabo/sysinfo-process-enhanced-win32-x64-msvc/sysinfo.win32-x64-msvc.node',
      '/node_modules/@draculabo/sysinfo-process-enhanced-linux-x64-gnu/sysinfo.linux-x64-gnu.node',
      '/node_modules/@draculabo/sysinfo-process-enhanced-darwin-arm64/sysinfo.darwin-arm64.node',
    ];
    expect(runtimePaths.map(shouldIgnorePackagePath)).toEqual(runtimePaths.map(() => false));
  });
});
