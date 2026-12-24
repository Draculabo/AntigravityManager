import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from '@/components/ui/dialog';
import { WeeklyWarmupSettings } from './WeeklyWarmupSettings';

import { Button } from '@/components/ui/button';
import { useTranslation } from 'react-i18next';
import { ManualWarmupDialog } from './ManualWarmupDialog';
import { canShowManualWarmup } from '../utils/accountValidationStatus';
import type { CloudAccountView } from '../services/cloud-account-view';
import type { WeeklyWarmupConfig } from '../services/weekly-warmup-contract';
export function AccountWarmupBar({
  accounts,
  warmupConfig,
}: {
  accounts: readonly CloudAccountView[];
  warmupConfig: WeeklyWarmupConfig;
}) {
  const { t } = useTranslation();
  const eligible = accounts.filter((account) => canShowManualWarmup(account, t));
  return (
    <section className="bg-card flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs">
      <span
        className={
          warmupConfig.enabled
            ? 'bg-success size-1.5 rounded-full'
            : 'bg-muted-foreground size-1.5 rounded-full'
        }
      />
      <strong>{t('settings.weekly-warmup.title')}</strong>
      {t(warmupConfig.enabled ? 'cloud.search.on' : 'cloud.search.off')}
      {warmupConfig.enabled &&
        warmupConfig.groups.map((group) => t(`settings.weekly-warmup.group.${group}`)).join(' · ')}
      {eligible.length > 0 && (
        <Dialog>
          <DialogTrigger asChild>
            <Button className="ml-auto" variant="outline" size="xs">
              {t('cloud.card.warm-now')}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>{t('cloud.card.warm-now')}</DialogTitle>
            <DialogDescription>{t('cloud.card.warm-cost')}</DialogDescription>
            <ul className="max-h-[50vh] divide-y overflow-auto">
              {eligible.map((account) => (
                <li
                  key={account.id}
                  className="flex items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="truncate" title={account.email}>
                    {account.email}
                  </span>
                  <ManualWarmupDialog accountId={account.id} email={account.email} />
                </li>
              ))}
            </ul>
          </DialogContent>
        </Dialog>
      )}
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="ghost" size="xs">
            {t('cloud.search.configure')}
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle className="sr-only">{t('settings.weekly-warmup.title')}</DialogTitle>
          <DialogDescription className="sr-only">
            {t('settings.weekly-warmup.description')}
          </DialogDescription>
          <WeeklyWarmupSettings />
        </DialogContent>
      </Dialog>
    </section>
  );
}
