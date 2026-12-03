import fs from 'node:fs/promises';
import { hasErrorCode } from '@/shared/errors/error-guards';
import { writeFileAtomic } from '@/shared/persistence/atomic-json-file';
import { CloudAccountFileError } from './cloud-account-file.error';
import { exportCloudAccounts, importCloudAccounts } from './cloud-account-file-policy.service';
import {
  CloudAccountImportFileInputSchema,
  CloudAccountExportFileInputSchema,
  type CloudAccountImportProgress,
  type ImportStrategy,
} from './cloud-account-file.schema';

const activeImports = new Map<string, CloudAccountImportProgress>();

export function getCloudAccountImportProgress(
  operationId: string,
): CloudAccountImportProgress | null {
  return activeImports.get(operationId) ?? null;
}

export async function importCloudAccountFile(
  filePath: string,
  strategy: ImportStrategy,
  operationId?: string,
) {
  if (!CloudAccountImportFileInputSchema.safeParse({ filePath, strategy, operationId }).success) {
    throw new CloudAccountFileError('read-failed');
  }
  if (operationId && (activeImports.has(operationId) || activeImports.size >= 32)) {
    throw new CloudAccountFileError('import-failed');
  }
  if (operationId) {
    activeImports.set(operationId, { phase: 'reading' });
  }
  try {
    const content = await readCloudAccountImportFile(filePath);
    return await importCloudAccounts(content, strategy, (progress) => {
      if (operationId) {
        activeImports.set(operationId, progress);
      }
    });
  } catch (error) {
    throw error instanceof CloudAccountFileError
      ? error
      : new CloudAccountFileError('import-failed');
  } finally {
    if (operationId) {
      activeImports.delete(operationId);
    }
  }
}

async function readCloudAccountImportFile(filePath: string): Promise<string> {
  try {
    const file = await fs.open(filePath, 'r');
    try {
      const stats = await file.stat();
      if (!stats.isFile()) {
        throw new CloudAccountFileError('read-failed');
      }
      return await file.readFile('utf8');
    } finally {
      await file.close();
    }
  } catch (error) {
    if (
      hasErrorCode(error, 'ERR_FS_FILE_TOO_LARGE') ||
      hasErrorCode(error, 'ERR_STRING_TOO_LONG')
    ) {
      throw new CloudAccountFileError('file-too-large');
    }
    throw new CloudAccountFileError('read-failed');
  }
}

export async function exportCloudAccountFile(
  filePath: string,
  stripTokens: boolean,
  accountIds?: string[],
): Promise<{ status: 'saved' }> {
  if (!CloudAccountExportFileInputSchema.safeParse({ filePath, stripTokens, accountIds }).success) {
    throw new CloudAccountFileError('write-failed');
  }
  try {
    const content = await exportCloudAccounts(stripTokens, accountIds);
    await writeFileAtomic(filePath, content, { mode: 0o600 });
    return { status: 'saved' };
  } catch {
    throw new CloudAccountFileError('write-failed');
  }
}
