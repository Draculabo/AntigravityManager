import { useRef, useState } from 'react';
import { useAccountSelection, useAccountSelectionStore } from '../stores/AccountSelectionProvider';
import { getSelectedVisibleAccountIds } from '../stores/account-selection';
import type { BatchAccount, BatchProxyResult } from '../hooks/useCloudAccountBatchActions';
import { Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface CloudAccountBatchActionBarProps {
  visibleAccounts: readonly BatchAccount[];
  onRefreshSelected: () => Promise<void>;
  onDeleteSelected: (accountIds: string[]) => Promise<void>;
  onSetProxyEnabled: (
    accounts: readonly BatchAccount[],
    enabled: boolean,
  ) => Promise<BatchProxyResult>;
}

type BatchAction =
  | { kind: 'refresh' }
  | { kind: 'delete'; accountIds: string[] }
  | { kind: 'proxy'; accounts: readonly BatchAccount[]; enabled: boolean };

type BatchConfirmation = Exclude<BatchAction, { kind: 'refresh' }>;

export function CloudAccountBatchActionBar({
  visibleAccounts,
  onRefreshSelected,
  onDeleteSelected,
  onSetProxyEnabled,
}: CloudAccountBatchActionBarProps) {
  const { t } = useTranslation();
  const store = useAccountSelectionStore();
  const [confirmation, setConfirmation] = useState<BatchConfirmation | null>(null);
  const [pending, setPending] = useState<BatchAction['kind'] | null>(null);
  const [proxyResult, setProxyResult] = useState<BatchProxyResult | null>(null);
  const operationPending = useRef(false);
  const confirmationTrigger = useRef<HTMLButtonElement | null>(null);
  const resultSummary = useRef<HTMLParagraphElement>(null);
  const selectedCount = useAccountSelection(
    (state) => visibleAccounts.filter((account) => state.selectedIds.has(account.id)).length,
  );
  const onClearSelection = useAccountSelection((state) => state.clear);

  const confirmDelete = (trigger: HTMLButtonElement) => {
    const accountIds = getSelectedVisibleAccountIds(
      store.getState().selectedIds,
      visibleAccounts.map((account) => account.id),
    );
    if (accountIds.length > 0) {
      confirmationTrigger.current = trigger;
      setConfirmation({ kind: 'delete', accountIds });
    }
  };

  const confirmProxyAccess = (trigger: HTMLButtonElement, enabled: boolean) => {
    const { selectedIds } = store.getState();
    const accounts = visibleAccounts.filter((account) => selectedIds.has(account.id));
    if (accounts.length > 0) {
      confirmationTrigger.current = trigger;
      setConfirmation({ kind: 'proxy', accounts, enabled });
    }
  };

  const runAction = async (action: BatchAction) => {
    if (operationPending.current) {
      return;
    }
    operationPending.current = true;
    setPending(action.kind);
    try {
      switch (action.kind) {
        case 'refresh':
          await onRefreshSelected();
          return;
        case 'delete':
          await onDeleteSelected(action.accountIds);
          break;
        case 'proxy':
          setProxyResult(await onSetProxyEnabled(action.accounts, action.enabled));
          break;
      }
      setConfirmation(null);
    } finally {
      operationPending.current = false;
      setPending(null);
    }
  };

  if (selectedCount === 0 && !confirmation && !pending && !proxyResult) {
    return null;
  }

  return (
    <>
      <div
        role="region"
        aria-label={t('cloud.batch.actions')}
        aria-busy={pending !== null}
        className="bg-card sticky bottom-4 z-30 mx-auto flex w-fit max-w-full flex-col gap-2 rounded-lg border px-4 py-3 shadow-md"
      >
        {(selectedCount > 0 || pending) && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <div className="flex items-center gap-2 border-r pr-3">
              <span className="text-sm font-semibold">
                {t('cloud.batch.selected', { count: selectedCount })}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 rounded-full"
                onClick={onClearSelection}
                disabled={pending !== null}
                aria-label={t('cloud.batch.clear')}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => runAction({ kind: 'refresh' })}
              disabled={pending !== null}
            >
              {pending === 'refresh' ? (
                <Loader2 className="mr-2 h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-3 w-3" />
              )}
              {t('cloud.batch.refresh')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={pending !== null}
              onClick={(event) => confirmProxyAccess(event.currentTarget, true)}
            >
              {t('cloud.batch.enable-proxy')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={pending !== null}
              onClick={(event) => confirmProxyAccess(event.currentTarget, false)}
            >
              {t('cloud.batch.disable-proxy')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={pending !== null}
              onClick={(event) => confirmDelete(event.currentTarget)}
            >
              <Trash2 className="mr-2 h-3 w-3" />
              {t('cloud.batch.delete')}
            </Button>
          </div>
        )}
        <div className={proxyResult ? 'relative max-w-xl pr-9' : 'sr-only'}>
          <p role="status" tabIndex={-1} ref={resultSummary} className="py-1 text-sm font-medium">
            {proxyResult &&
              t('cloud.batch.proxy-result', {
                successful: proxyResult.successful,
                failed: proxyResult.failures.length,
              })}
          </p>
          {proxyResult && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-0 right-0 size-7"
              onClick={() => setProxyResult(null)}
              disabled={pending !== null}
              aria-label={t('cloud.batch.dismiss-proxy-result')}
            >
              <X className="size-4" />
            </Button>
          )}
          {proxyResult && proxyResult.failures.length > 0 && (
            <ul
              tabIndex={0}
              className="text-muted-foreground max-h-40 list-disc space-y-1 overflow-auto pl-4 text-sm"
            >
              {proxyResult.failures.map((failure) => (
                <li key={failure.id} className="break-words">
                  <span className="text-foreground font-medium">{failure.email}</span>{' '}
                  {failure.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <Dialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open && !operationPending.current) {
            setConfirmation(null);
          }
        }}
      >
        {confirmation && (
          <DialogContent
            closeDisabled={pending !== null}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (confirmationTrigger.current?.isConnected) {
                confirmationTrigger.current.focus();
              } else {
                resultSummary.current?.focus();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {confirmation.kind === 'delete'
                  ? t('cloud.batch.delete-title', { count: confirmation.accountIds.length })
                  : t(
                      confirmation.enabled
                        ? 'cloud.batch.enable-proxy-title'
                        : 'cloud.batch.disable-proxy-title',
                      { count: confirmation.accounts.length },
                    )}
              </DialogTitle>
              <DialogDescription>
                {confirmation.kind === 'delete'
                  ? t('cloud.batch.confirmDelete', { count: confirmation.accountIds.length })
                  : t(
                      confirmation.enabled
                        ? 'cloud.batch.confirm-enable-proxy'
                        : 'cloud.batch.confirm-disable-proxy',
                      { count: confirmation.accounts.length },
                    )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                autoFocus
                disabled={pending !== null}
                onClick={() => setConfirmation(null)}
              >
                {t('cloud.batch.cancel')}
              </Button>
              <Button
                variant={confirmation.kind === 'delete' ? 'destructive' : 'default'}
                disabled={pending !== null}
                aria-busy={pending !== null}
                onClick={() => runAction(confirmation)}
              >
                {pending !== null && <Loader2 className="mr-2 size-4 animate-spin" />}
                {confirmation.kind === 'delete'
                  ? t('cloud.batch.delete')
                  : t(
                      confirmation.enabled
                        ? 'cloud.batch.enable-proxy'
                        : 'cloud.batch.disable-proxy',
                    )}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
