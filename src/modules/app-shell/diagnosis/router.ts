import { os } from '@orpc/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import skill from './SKILL.md?raw';
import { app } from 'electron';
import { z } from 'zod';
import { logger } from '@/shared/logging/logger';
import { readSelectedDiagnosticLogs } from '../diagnostic-logs/desktop-service';
import { currentEnvironment } from '../bug-report-environment-main';
import { buildPreview } from './preview';
import {
  createInput,
  previewInput,
  previewSchema,
  packageSchema,
  type DiagnosisPreview,
} from './schema';
import { createPackage, listPackages, openPackage, removePackage, exportPackage } from './store';

const snapshots = new Map<string, DiagnosisPreview>();

async function prepare(input: z.infer<typeof previewInput>) {
  const logs = await readSelectedDiagnosticLogs(Date.now()).catch(() => {
    logger.warn('Diagnostic logs unavailable for troubleshooting');
    return [];
  });
  const preview = buildPreview(
    input.source,
    input.details,
    currentEnvironment(),
    logs,
    app.isPackaged,
  );
  if (snapshots.size >= 8) {
    const oldest = snapshots.keys().next().value;
    if (oldest) {
      snapshots.delete(oldest);
    }
  }
  snapshots.set(preview.id, preview);
  setTimeout(() => {
    snapshots.delete(preview.id);
  }, 10 * 60_000).unref();
  return preview;
}

async function save(input: z.infer<typeof createInput>) {
  const snapshot = snapshots.get(input.id);
  if (!snapshot || input.keys.some((key) => !snapshot.sections.some((s) => s.key === key))) {
    throw new Error('Please preview this report again');
  }
  snapshots.delete(input.id);
  return createPackage(snapshot, input.keys, input.reproduction);
}

export const diagnosisRouter = {
  skillPath: os.output(z.string()).handler(async () => {
    const file = app.isPackaged
      ? path.join(process.resourcesPath, 'diagnosis', 'SKILL.md')
      : path.join(app.getAppPath(), 'src/modules/app-shell/diagnosis/SKILL.md');
    if ((await readFile(file, 'utf8')) !== skill) {
      throw new Error('The troubleshooting guide does not match this build');
    }
    return file;
  }),
  preview: os
    .input(previewInput)
    .output(previewSchema)
    .handler(({ input }) => prepare(input)),
  create: os
    .input(createInput)
    .output(packageSchema)
    .handler(({ input }) => save(input)),
  list: os.output(z.array(packageSchema)).handler(() => listPackages()),
  open: os
    .input(z.uuid())
    .output(z.boolean())
    .handler(({ input }) => openPackage(input)),
  remove: os
    .input(z.uuid())
    .output(z.boolean())
    .handler(({ input }) => removePackage(input)),
  exportZip: os
    .input(z.uuid())
    .output(z.boolean())
    .handler(({ input }) => exportPackage(input)),
};
