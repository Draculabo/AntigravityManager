import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, DatabaseZap, FileDown, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useToast } from '@/components/ui/use-toast';
import { useExportCloudAccounts } from '../hooks/useCloudAccounts';
import {
  LocalAccountImportDialog,
  type LocalAccountImportDialogHandle,
} from '../local-import/components/LocalAccountImportDialog';
import {
  CLOUD_ACCOUNT_SELECTED_EXPORT_LIMIT,
  readCloudAccountFileErrorCode,
  type CloudAccountImportSummary,
} from '../services/cloud-account-file.schema';
import { CloudAccountFileImportPanel } from './CloudAccountFileImportPanel';
import { useAccountSelection, useAccountSelectionStore } from '../stores/AccountSelectionProvider';
import { getSelectedVisibleAccountIds } from '../stores/account-selection';

export function CloudAccountTransferMenu({ visibleAccountIds }: { visibleAccountIds: string[] }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [fileDialog, setFileDialog] = useState<'import' | 'export' | null>(null);
  const [exportIds, setExportIds] = useState<string[] | undefined>();
  const selection = useAccountSelectionStore();
  const selectedCount = useAccountSelection(
    (state) => visibleAccountIds.filter((id) => state.selectedIds.has(id)).length,
  );
  const menuButton = useRef<HTMLButtonElement>(null);
  const localImportDialog = useRef<LocalAccountImportDialogHandle>(null);
  const launchingDialog = useRef(false);
  const [isImporting, setIsImporting] = useState(false);
  const exportMutation = useExportCloudAccounts();

  const fileErrorMessage = (error: unknown) =>
    t(`cloud.exportImport.file-errors.${readCloudAccountFileErrorCode(error) ?? 'import-failed'}`);

  const handleExport = async (stripTokens: boolean) => {
    try {
      const result = await exportMutation.mutateAsync(
        exportIds ? { stripTokens, accountIds: exportIds } : { stripTokens },
      );
      if (result.status === 'cancelled') {
        return;
      }
      setFileDialog(null);
      toast({ title: t('cloud.exportImport.exportSuccess') });
    } catch (error) {
      toast({
        error,
        title: t('cloud.error.loadFailed'),
        description: fileErrorMessage(error),
        variant: 'destructive',
      });
    }
  };

  const handleImported = (result: CloudAccountImportSummary) => {
    setFileDialog(null);
    toast({ title: t('cloud.exportImport.importSuccess', result) });
    if (result.failed > 0) {
      toast({
        title: t('cloud.exportImport.importErrors', { count: result.failed }),
        description: result.errors
          .slice(0, 3)
          .map(({ email, code }) =>
            [email, t(`cloud.exportImport.file-errors.${code}`)].filter(Boolean).join(': '),
          )
          .join('\n'),
        variant: 'destructive',
      });
    }
  };

  const openDialog = (open: () => void) => {
    launchingDialog.current = true;
    open();
  };

  const restoreMenuFocus = (event: Event) => {
    event.preventDefault();
    menuButton.current?.focus();
  };

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button ref={menuButton} variant="outline">
            {t('cloud.exportImport.transfer-menu')}
            <ChevronDown className="size-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (launchingDialog.current) {
              event.preventDefault();
              launchingDialog.current = false;
            }
          }}
        >
          <DropdownMenuItem
            className="gap-2"
            onSelect={() => openDialog(() => localImportDialog.current?.open())}
          >
            <DatabaseZap className="size-4" aria-hidden="true" />
            {t('cloud.localImport.trigger')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="gap-2"
            onSelect={() => openDialog(() => setFileDialog('import'))}
          >
            <Upload className="size-4" aria-hidden="true" />
            {t('cloud.exportImport.import-from-file')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="gap-2"
            onSelect={() =>
              openDialog(() => {
                setExportIds(undefined);
                setFileDialog('export');
              })
            }
          >
            <FileDown className="size-4" aria-hidden="true" />
            {t('cloud.exportImport.exportTitle')}
          </DropdownMenuItem>
          {selectedCount > 0 && (
            <DropdownMenuItem
              className="gap-2"
              disabled={selectedCount > CLOUD_ACCOUNT_SELECTED_EXPORT_LIMIT}
              onSelect={() => {
                const ids = getSelectedVisibleAccountIds(
                  selection.getState().selectedIds,
                  visibleAccountIds,
                );
                if (ids.length === 0 || ids.length > CLOUD_ACCOUNT_SELECTED_EXPORT_LIMIT) {
                  return;
                }
                openDialog(() => {
                  setExportIds(ids);
                  setFileDialog('export');
                });
              }}
            >
              <FileDown className="size-4" aria-hidden="true" />
              {selectedCount > CLOUD_ACCOUNT_SELECTED_EXPORT_LIMIT
                ? t('cloud.exportImport.selected-limit', {
                    max: CLOUD_ACCOUNT_SELECTED_EXPORT_LIMIT,
                  })
                : t('cloud.exportImport.export-selected')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <LocalAccountImportDialog ref={localImportDialog} onCloseAutoFocus={restoreMenuFocus} />
      <Dialog
        open={fileDialog === 'export'}
        onOpenChange={(open) => {
          if (!open && !exportMutation.isPending) {
            setFileDialog(null);
          }
        }}
      >
        <DialogContent
          className="grid-cols-1 overflow-x-hidden sm:max-w-[500px]"
          onCloseAutoFocus={restoreMenuFocus}
          closeDisabled={exportMutation.isPending}
        >
          <DialogHeader className="min-w-0 pr-8">
            <DialogTitle className="break-words">
              {t(
                exportIds ? 'cloud.exportImport.export-selected' : 'cloud.exportImport.exportTitle',
              )}
            </DialogTitle>
            <DialogDescription className="leading-relaxed break-words">
              {exportIds
                ? t('cloud.exportImport.selected-count', { count: exportIds.length })
                : t('cloud.exportImport.exportDesc')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex w-full min-w-0 flex-col gap-2 sm:flex-col sm:items-stretch sm:justify-start sm:space-x-0">
            <Button
              variant="outline"
              onClick={() => handleExport(false)}
              disabled={exportMutation.isPending}
              className="h-auto min-h-9 w-full min-w-0 shrink px-4 py-2 text-center break-words whitespace-normal"
              aria-busy={exportMutation.isPending}
            >
              {exportMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('cloud.exportImport.includeTokens')}
            </Button>
            <Button
              onClick={() => handleExport(true)}
              disabled={exportMutation.isPending}
              className="h-auto min-h-9 w-full min-w-0 shrink px-4 py-2 text-center break-words whitespace-normal"
              aria-busy={exportMutation.isPending}
            >
              {exportMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('cloud.exportImport.stripTokens')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={fileDialog === 'import'}
        onOpenChange={(open) => {
          if (!open && !isImporting) {
            setFileDialog(null);
          }
        }}
      >
        <DialogContent
          className="sm:max-w-[500px]"
          onCloseAutoFocus={restoreMenuFocus}
          closeDisabled={isImporting}
        >
          <DialogHeader className="pr-8">
            <DialogTitle>{t('cloud.exportImport.importTitle')}</DialogTitle>
            <DialogDescription>{t('cloud.exportImport.importDesc')}</DialogDescription>
          </DialogHeader>
          <CloudAccountFileImportPanel
            onBusyChange={setIsImporting}
            onImported={handleImported}
            onClose={() => setFileDialog(null)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
