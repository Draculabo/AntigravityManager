import { defineConfig } from 'vitest/config';
import path from 'path';
import { sessionActivityRecorder } from './vite.session-activity-recorder.mjs';

export default defineConfig({
  plugins: [sessionActivityRecorder()],
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), './src'),
      // Mock native modules that fail to load in test environment
      keytar: path.resolve(process.cwd(), './src/mocks/empty.ts'),
      'better-sqlite3': path.resolve(process.cwd(), './src/mocks/empty.ts'),
      electron: path.resolve(process.cwd(), './src/mocks/electron.ts'),
    },
  },
  test: {
    // Bound concurrent module loading on hosts that report many logical CPUs.
    maxWorkers: 4,
    globals: true,
    environment: 'happy-dom',
    include: ['src/tests/unit/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/tests/support/no-app-launch.setup.ts'],
  },
});
