import { useTranslation } from 'react-i18next';
import { cn } from '@/shared/ui/utils';
import type { SessionActivityStatus as Status } from '../contracts';

const statusColors: Record<Status, string> = {
  'awaiting-confirmation': 'text-warning',
  running: 'text-success',
  'recently-active': 'text-info',
  finished: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
};

export function SessionActivityStatus({ status, count }: { status: Status; count?: number }) {
  const { t } = useTranslation();
  return (
    <span className={cn('inline-flex items-center gap-1.5 font-medium', statusColors[status])}>
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      {count !== undefined && <span className="tabular-nums">{count}</span>}
      {t(`session-activity.status-${status}`)}
    </span>
  );
}
