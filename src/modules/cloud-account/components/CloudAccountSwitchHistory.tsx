import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { getSwitchStatus } from '../actions/cloud';
import type { CloudAccountSwitchHistoryEntry } from '../cloud-account-switch-history.schema';
import type { CloudAccountView } from '../services/cloud-account-view';

const targetLabels = {
  classic: 'cloud.card.client-app',
  ide: 'cloud.card.client-ide',
  agy: 'cloud.card.client-cli',
  acp: 'cloud.card.client-acp',
} satisfies Record<CloudAccountSwitchHistoryEntry['target'], string>;

interface CloudAccountSwitchHistoryProps {
  accounts: readonly Pick<CloudAccountView, 'id' | 'email'>[];
}

export function CloudAccountSwitchHistory({ accounts }: CloudAccountSwitchHistoryProps) {
  const { t } = useTranslation();

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="text-muted-foreground h-6 px-1 text-xs"
        >
          <History aria-hidden="true" />
          {t('cloud.switch-history.title')}
        </Button>
      </DialogTrigger>
      <DialogContent
        overlayClassName="bg-zinc-900/25"
        className="max-h-[calc(100dvh-48px)] max-w-[440px] grid-rows-[auto_minmax(0,1fr)] overflow-hidden px-5 py-4"
      >
        <DialogHeader className="-mx-5 border-b px-5 pr-12 pb-3">
          <DialogTitle>{t('cloud.switch-history.title')}</DialogTitle>
          <DialogDescription>{t('cloud.switch-history.description')}</DialogDescription>
        </DialogHeader>
        <SwitchHistoryEntries accounts={accounts} />
      </DialogContent>
    </Dialog>
  );
}

function SwitchHistoryEntries({ accounts }: CloudAccountSwitchHistoryProps) {
  const { t, i18n } = useTranslation();
  const history = useQuery({
    queryKey: ['cloud-account', 'switch-history'],
    queryFn: async () => {
      const status = await getSwitchStatus({ includeRecentSwitches: true });
      return status.recentSwitches ?? null;
    },
    gcTime: 0,
    retry: false,
  });

  if (history.isPending) {
    return (
      <p role="status" className="text-muted-foreground">
        {t('cloud.switch-history.loading')}
      </p>
    );
  }

  if (history.isError || history.data === null) {
    return (
      <div className="space-y-3 overflow-y-auto">
        <p role="alert" className="text-destructive">
          {t('cloud.switch-history.load-failed')}
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => history.refetch()}
          disabled={history.isFetching}
        >
          {t('action.retry')}
        </Button>
      </div>
    );
  }

  if (history.data.length === 0) {
    return (
      <p role="status" className="text-muted-foreground">
        {t('cloud.switch-history.empty')}
      </p>
    );
  }

  const emailsById = new Map(accounts.map(({ id, email }) => [id, email]));
  const dateTime = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const milliseconds = new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit',
    unit: 'millisecond',
  });
  const seconds = new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 3,
  });
  const entries = history.data.toSorted((first, second) => second.timestamp - first.timestamp);

  return (
    <ol
      aria-label={t('cloud.switch-history.title')}
      tabIndex={0}
      className="divide-border focus-visible:outline-ring divide-y overflow-y-auto overscroll-contain rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      {entries.map((entry) => {
        const email = entry.accountId ? emailsById.get(entry.accountId) : undefined;
        return (
          <li key={entry.id} className="space-y-1 px-2 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="min-w-0 font-medium wrap-anywhere">
                {email ?? t('cloud.switch-history.unknown-account')}
              </p>
              <time
                dateTime={new Date(entry.timestamp).toISOString()}
                className="text-muted-foreground text-xs tabular-nums"
              >
                {dateTime.format(entry.timestamp)}
              </time>
            </div>
            <p className="text-muted-foreground text-xs">
              {t(targetLabels[entry.target])}
              <span aria-hidden="true"> · </span>
              {t(`cloud.switch-history.trigger.${entry.trigger}`)}
              <span aria-hidden="true"> · </span>
              <span className="tabular-nums">
                {entry.durationMs < 1000
                  ? milliseconds.format(entry.durationMs)
                  : seconds.format(entry.durationMs / 1000)}
              </span>
            </p>
            {entry.result === 'failed' ? (
              <p className="text-destructive text-xs font-medium">
                {t('cloud.switch-history.failed', {
                  stage: t(`cloud.switch-history.stage.${entry.stage}`),
                })}
              </p>
            ) : (
              <p className="text-success text-xs font-medium">
                {t('cloud.switch-history.confirmed')}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
