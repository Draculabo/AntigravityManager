import fs from 'node:fs/promises';
import { writeFileAtomic } from '@/shared/persistence/atomic-json-file';
import { CloudAccountFileError } from './cloud-account-file.error';
import { exportCloudAccounts, importCloudAccounts } from './cloud-account-file-policy.service';
import {
  CLOUD_ACCOUNT_IMPORT_MAX_BYTES,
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
  let content: string;
  try {
    const file = await fs.open(filePath, 'r');
    try {
      const stats = await file.stat();
      if (!stats.isFile()) {
        throw new CloudAccountFileError('read-failed');
      }
      if (stats.size > CLOUD_ACCOUNT_IMPORT_MAX_BYTES) {
        throw new CloudAccountFileError('file-too-large');
      }
      // Read at most one byte beyond the limit even if the file grows after stat.
      const bytes = Buffer.alloc(CLOUD_ACCOUNT_IMPORT_MAX_BYTES + 1);
      let size = 0;
      while (size < bytes.length) {
        const { bytesRead } = await file.read(bytes, size, bytes.length - size, null);
        if (bytesRead === 0) {
          break;
        }
        size += bytesRead;
      }
      if (size > CLOUD_ACCOUNT_IMPORT_MAX_BYTES) {
        throw new CloudAccountFileError('file-too-large');
      }
      content = bytes.subarray(0, size).toString('utf8');
    } finally {
      await file.close();
    }
  } catch (error) {
    throw error instanceof CloudAccountFileError ? error : new CloudAccountFileError('read-failed');
  }
  return content;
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
