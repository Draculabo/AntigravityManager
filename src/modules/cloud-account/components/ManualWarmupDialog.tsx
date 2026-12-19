import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Flame, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ipc } from '@/ipc/manager';
import type { ManualWarmupResult } from '../services/weekly-warmup-contract';

export function ManualWarmupDialog({ accountId, email }: { accountId: string; email: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ManualWarmupResult | 'error' | null>(null);
  const label = t('cloud.card.warm-now');
  async function confirm() {
    setPending(true);
    try {
      setResult(await ipc.client.cloud.manualWarmup({ accountId }));
    } catch {
      setResult('error');
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) {
          setOpen(next);
          setResult(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="icon-xs" variant="ghost" title={label} aria-label={label}>
          <Flame aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent closeDisabled={pending} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            <span className="mb-2 block font-medium break-all">{email}</span>
            {t('cloud.card.warm-cost')}
          </DialogDescription>
        </DialogHeader>
        <div role="status" className="text-sm empty:hidden">
          {result === 'error'
            ? t('cloud.card.warm-error')
            : result &&
              (result.succeeded + result.failed === 0
                ? t('cloud.card.warm-none')
                : t('cloud.card.warm-result', { ...result }))}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
            {t(result ? 'common.close' : 'common.cancel')}
          </Button>
          {!result && (
            <Button onClick={confirm} disabled={pending} aria-busy={pending}>
              {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              {label}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
