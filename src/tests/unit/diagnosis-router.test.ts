// @vitest-environment node
import { call } from '@orpc/server';
import path from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { app } from 'electron';
import { afterEach, expect, it, vi } from 'vitest';
import { diagnosisRouter } from '@/modules/app-shell/diagnosis/router';
import { createPackage, removePackage } from '@/modules/app-shell/diagnosis/store';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getVersion: () => 'test' },
}));
vi.mock('@/shared/logging/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/modules/app-shell/diagnostic-logs/desktop-service', () => ({
  readSelectedDiagnosticLogs: async () => [],
}));
vi.mock('@/modules/app-shell/diagnosis/store', () => ({
  createPackage: vi.fn(async ({ id }) => ({ id, createdAt: 1, instruction: 'Read the Skill' })),
  removePackage: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('resolves the development guide without creating a package', async () => {
  expect(await call(diagnosisRouter.skillPath, undefined)).toBe(
    path.resolve('src/modules/app-shell/diagnosis/SKILL.md'),
  );
  expect(createPackage).not.toHaveBeenCalled();
});

it('refuses to hand off a file with different contents', async () => {
  const root = await mkdtemp(path.resolve('.test-guide-'));
  const appPath = vi.spyOn(app, 'getAppPath').mockReturnValueOnce(root);
  try {
    const dir = path.join(root, 'src/modules/app-shell/diagnosis');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'SKILL.md'), 'changed');
    await expect(call(diagnosisRouter.skillPath, undefined)).rejects.toThrow(/does not match/);
  } finally {
    appPath.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});

it('only accepts the reviewed snapshot once and forbids renderer-provided file paths', async () => {
  const preview = await call(diagnosisRouter.preview, { source: 'error', details: 'Failure' });
  const input = { id: preview.id, keys: ['error' as const], reproduction: '' as const };
  await call(diagnosisRouter.create, input);
  expect(createPackage).toHaveBeenCalledExactlyOnceWith(preview, ['error'], '');
  await expect(call(diagnosisRouter.create, input)).rejects.toThrow();
  await expect(call(diagnosisRouter.remove, '../other')).rejects.toThrow();
  expect(removePackage).not.toHaveBeenCalled();
  expect(createPackage).toHaveBeenCalledOnce();
});

it('requires a new preview after the review window expires', async () => {
  vi.useFakeTimers();
  const { id } = await call(diagnosisRouter.preview, { source: 'settings', details: '' });
  vi.advanceTimersByTime(600000);
  await expect(
    call(diagnosisRouter.create, { id, keys: ['status'], reproduction: '' }),
  ).rejects.toThrow();
  expect(createPackage).not.toHaveBeenCalled();
});
