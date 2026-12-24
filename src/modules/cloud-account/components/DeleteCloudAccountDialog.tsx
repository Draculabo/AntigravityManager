import { Loader2, Trash2 } from 'lucide-react';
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
import type { OrganizedCloudAccountView } from '../cloud-account-organization.schema';

export interface DeleteCloudAccountDialogProps {
  account: OrganizedCloudAccountView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (accountId: string) => void;
  isDeleting?: boolean;
}

export function DeleteCloudAccountDialog({
  account,
  open,
  onOpenChange,
  onConfirm,
  isDeleting = false,
}: DeleteCloudAccountDialogProps) {
  const { t } = useTranslation();

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && isDeleting) {
      return;
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md" closeDisabled={isDeleting}>
        <DialogHeader>
          <DialogTitle className="text-destructive">{t('cloud.card.delete')}</DialogTitle>
          <DialogDescription>{t('cloud.toast.deleteConfirm')}</DialogDescription>
        </DialogHeader>

        {account && (
          <div className="border-border bg-muted/40 space-y-1 rounded-lg border p-3 text-xs">
            <p className="text-foreground truncate font-semibold">
              {account.name || t('cloud.card.unknown')}
            </p>
            <p className="text-muted-foreground font-mono break-all">{account.email}</p>
            {(account.organization?.alias || account.organization?.group) && (
              <p className="text-muted-foreground truncate">
                {[account.organization.alias, account.organization.group]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={isDeleting}
            onClick={() => handleOpenChange(false)}
          >
            {t('cloud.batch.cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={isDeleting || !account}
            aria-busy={isDeleting}
            onClick={() => {
              if (account) {
                onConfirm(account.id);
              }
            }}
          >
            {isDeleting ? (
              <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="mr-2 size-4" aria-hidden="true" />
            )}
            {t('cloud.card.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
