// @vitest-environment node
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createPackage,
  exportPackage,
  listPackages,
  openPackage,
  prunePackages,
  removePackage,
} from '@/modules/app-shell/diagnosis/store';
import type { DiagnosisPreview } from '@/modules/app-shell/diagnosis/schema';

const desktop = vi.hoisted(() => ({
  getPath: vi.fn(),
  openPath: vi.fn(),
  showSaveDialog: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getPath: desktop.getPath, isPackaged: true },
  shell: desktop,
  dialog: desktop,
}));
vi.mock('@/shared/logging/logger', () => ({ logger: { warn: vi.fn() } }));

let home: string;
let dir: string;
const preview: DiagnosisPreview = {
  id: randomUUID(),
  sections: [
    { key: 'error', text: 'Cannot start the client.' },
    { key: 'logs', text: 'Omitted event' },
  ],
  redactions: ['email'],
};
const names = [
  'SKILL.md',
  'agent-task.md',
  'diagnostic-context.json',
  'diagnostic-context.md',
  'redaction-report.md',
  'reproduction.md',
];

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(process.cwd(), '.tmp-diagnosis-'));
  dir = path.join(home, 'diagnostics', preview.id);
  desktop.getPath.mockReturnValue(home);
  desktop.openPath.mockResolvedValue('');
  Object.defineProperty(process, 'resourcesPath', { value: home, configurable: true });
});
afterEach(async () => {
  Reflect.deleteProperty(process, 'resourcesPath');
  vi.restoreAllMocks();
  vi.clearAllMocks();
  await fs.rm(home, { recursive: true, force: true });
});

it('resumes a portable six-file task and archives only the approved sections', async () => {
  const item = await createPackage(preview, ['error'], '');
  expect(item.instruction).toContain(JSON.stringify(path.join(dir, 'SKILL.md')));
  expect(item.instruction).toContain('standalone');
  expect(await listPackages()).toEqual([item]);
  expect(await openPackage(item.id)).toBe(true);
  expect(desktop.openPath).toHaveBeenCalledWith(dir);
  expect((await fs.readdir(dir)).sort()).toEqual(names);
  const skill = await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8');
  expect(skill.split(/\r?\n/, 2)).toEqual(['---', 'name: diagnosis']);
  await fs.writeFile(path.join(dir, 'private.txt'), 'Omitted event');
  const zipPath = path.join(home, 'diagnosis.zip');
  desktop.showSaveDialog
    .mockResolvedValueOnce({ canceled: true })
    .mockResolvedValueOnce({ filePath: zipPath });
  expect(await exportPackage(item.id)).toBe(false);
  expect(await exportPackage(item.id)).toBe(true);
  const zip = await JSZip.loadAsync(await fs.readFile(zipPath));
  expect(Object.keys(zip.files).sort()).toEqual(names);
  for (const name of names) {
    const text = await zip.files[name].async('string');
    expect(text).toBe(await fs.readFile(path.join(dir, name), 'utf8'));
    expect(text).not.toContain(home);
    expect(text).not.toContain('Omitted event');
  }
  const json = JSON.parse(await zip.files['diagnostic-context.json'].async('string'));
  expect(json).toEqual({
    ...preview,
    sections: [preview.sections[0]],
    version: 1,
    skillVersion: 1,
    createdAt: item.createdAt,
    reproduction: '',
  });
  expect(await zip.files['diagnostic-context.md'].async('string')).toContain(
    preview.sections[0].text,
  );
  expect(await removePackage(item.id)).toBe(true);
  expect(await fs.readdir(dir)).toEqual(['private.txt']);
});

it('expires only generated files after seven days, preserving user work', async () => {
  const item = await createPackage(preview, ['error'], '');
  const source = path.join(dir, 'source');
  await fs.mkdir(source);
  const time = vi.spyOn(Date, 'now');
  time.mockReturnValue(item.createdAt + 7 * 86400000 - 1);
  expect(await listPackages()).toEqual([item]);
  time.mockReturnValue(item.createdAt + 7 * 86400000);
  await prunePackages();
  expect(await fs.readdir(dir)).toEqual(['source']);
  expect(await listPackages()).toEqual([]);
});

it('refuses overwritten instructions, invalid selections and paths outside diagnostics', async () => {
  await expect(createPackage(preview, ['status'], '')).rejects.toThrow();
  await createPackage(preview, ['error'], '');
  await expect(createPackage(preview, ['logs'], '')).rejects.toThrow();
  await fs.writeFile(path.join(dir, 'SKILL.md'), 'changed');
  expect(await listPackages()).toEqual([]);
  await expect(exportPackage(preview.id)).rejects.toThrow();
  await expect(removePackage('../')).rejects.toThrow();
  expect(desktop.showSaveDialog).not.toHaveBeenCalled();
});

it('rejects redirected diagnosis roots', async () => {
  const other = path.join(home, 'other');
  await fs.mkdir(other);
  await fs.symlink(other, path.join(home, 'diagnostics'), 'junction');
  await expect(createPackage(preview, ['error'], '')).rejects.toThrow();
  expect(await fs.readdir(other)).toEqual([]);
});
