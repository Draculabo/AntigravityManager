import { dialog } from 'electron';
import { getCloudAccountAdapter } from './cloud-account-adapter';
import type { ImportStrategy } from '../services/cloud-account-file.schema';
import { CloudAccountExportFileInputSchema } from '../services/cloud-account-file.schema';
import {
  CloudAccountFileError,
  toCloudAccountFileORPCError,
} from '../services/cloud-account-file.error';

const filters = [{ name: 'JSON', extensions: ['json'] }];

export async function chooseAndImportCloudAccountFile(
  strategy: ImportStrategy,
  operationId?: string,
) {
  // Capture the owner before the dialog yields; a selection change must not redirect work.
  const owner = getCloudAccountAdapter();
  try {
    const selection = await dialog.showOpenDialog({ filters, properties: ['openFile'] });
    if (selection.canceled || selection.filePaths.length === 0) {
      return { status: 'cancelled' as const };
    }
    const summary = await owner.importFile(selection.filePaths[0], strategy, operationId);
    return { status: 'imported' as const, ...summary };
  } catch (error) {
    throw toCloudAccountFileORPCError(error, 'import-failed');
  }
}

export async function chooseAndExportCloudAccountFile(stripTokens: boolean, accountIds?: string[]) {
  const owner = getCloudAccountAdapter();
  try {
    const selection = await dialog.showSaveDialog({
      filters,
      defaultPath: `cloud-accounts-export-${new Date().toISOString().split('T')[0]}.json`,
    });
    if (selection.canceled || !selection.filePath) {
      return { status: 'cancelled' as const };
    }
    if (
      accountIds &&
      !CloudAccountExportFileInputSchema.safeParse({
        filePath: selection.filePath,
        stripTokens,
        accountIds,
      }).success
    ) {
      throw new CloudAccountFileError('write-failed');
    }
    return await owner.exportFile(selection.filePath, stripTokens, accountIds);
  } catch (error) {
    throw toCloudAccountFileORPCError(error, 'write-failed');
  }
}
