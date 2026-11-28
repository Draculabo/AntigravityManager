import { Code2, LayoutGrid, Monitor, Search, Terminal, UserRound, X } from 'lucide-react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/shared/ui/utils';
import {
  allSessions,
  groupSessionsByAccount,
  initialSessionFilters,
  referenceKey,
  workspaceLabel,
  type filterSessionActivity,
  type SessionActivityFilters,
} from '../session-list-model';
import { SessionActivityStatus } from './SessionActivityStatus';

const clientIcons = {
  app: Monitor,
  ide: Code2,
  cli: Terminal,
  'app-or-ide': LayoutGrid,
};

interface SessionActivityListProps {
  compactDetailOpen: boolean;
  filtered: ReturnType<typeof filterSessionActivity>;
  filters: SessionActivityFilters;
  onFiltersChange: (filters: SessionActivityFilters) => void;
  onSelect: (key: string) => void;
  selectedKey: string | undefined;
  selectedRow: RefObject<HTMLButtonElement | null>;
  number: Intl.NumberFormat;
  percent: Intl.NumberFormat;
}

export function SessionActivityList({
  compactDetailOpen,
  filtered,
  filters,
  onFiltersChange,
  onSelect,
  selectedKey,
  selectedRow,
  number,
  percent,
}: SessionActivityListProps) {
  const { t } = useTranslation();
  const { search } = filters;
  const { accounts, clients, accountFilter, clientFilter, visible } = filtered;
  const groups = groupSessionsByAccount(visible);
  return (
    <section
      aria-label={t('session-activity.sessions')}
      className={cn(
        'bg-muted/25 min-h-0 min-w-0 flex-col lg:flex lg:border-r',
        compactDetailOpen ? 'hidden' : 'flex',
      )}
    >
      <div className="shrink-0 border-b px-3 pt-3 pb-2.5">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4"
          />
          <Input
            type="text"
            className="bg-card border-border pr-8 pl-8"
            aria-label={t('session-activity.search')}
            placeholder={t('session-activity.search')}
            value={search}
            onChange={(event) => onFiltersChange({ ...filters, search: event.currentTarget.value })}
          />
          {search && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="absolute top-1 right-1 size-7"
              aria-label={t('session-activity.clear-search')}
              onClick={() => onFiltersChange({ ...filters, search: '' })}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          )}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Select
            value={accountFilter === '' ? 'unknown' : accountFilter}
            onValueChange={(value) =>
              onFiltersChange({ ...filters, account: value === 'unknown' ? '' : value })
            }
          >
            <SelectTrigger
              className="bg-card border-border h-8 min-w-0 text-xs"
              aria-label={t('session-activity.account')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={allSessions}>{t('session-activity.all-accounts')}</SelectItem>
              {[...accounts].map(([key, name]) => (
                <SelectItem key={key} value={key || 'unknown'}>
                  {name ?? t('session-activity.unconfirmed-account')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={clientFilter}
            onValueChange={(client) => onFiltersChange({ ...filters, client })}
          >
            <SelectTrigger
              className="bg-card border-border h-8 min-w-0 text-xs"
              aria-label={t('session-activity.client')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={allSessions}>{t('session-activity.all-clients')}</SelectItem>
              {[...clients].map((item) => (
                <SelectItem key={item} value={item}>
                  {t(`session-activity.client-${item}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {groups.size === 0 && (
          <div className="px-3 py-5 text-sm">
            <p className="text-muted-foreground">{t('session-activity.no-matches')}</p>
            <Button
              className="mt-2"
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onFiltersChange(initialSessionFilters)}
            >
              {t('session-activity.clear-filters')}
            </Button>
          </div>
        )}
        {[...groups].map(([key, group]) => (
          <div key={key} className="border-b last:border-b-0">
            <h2 className="text-muted-foreground flex items-center gap-2 px-3 pt-3 pb-1 text-xs font-medium">
              <UserRound aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate" title={accounts.get(key) ?? undefined}>
                {accounts.get(key) ?? t('session-activity.unconfirmed-account')}
              </span>
              <span className="tabular-nums">{number.format(group.length)}</span>
            </h2>
            <ul className="space-y-0.5 px-2 pb-2">
              {group.map((session) => {
                const rowKey = referenceKey(session.ref);
                const isSelected = rowKey === selectedKey;
                const workspace = workspaceLabel(session);
                const ClientIcon = clientIcons[session.client];
                const context = session.context;
                return (
                  <li key={rowKey}>
                    <button
                      ref={isSelected ? selectedRow : undefined}
                      type="button"
                      aria-current={isSelected || undefined}
                      className={cn(
                        'focus-visible:ring-ring flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-2 text-start transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none',
                        isSelected ? 'bg-accent' : 'hover:bg-muted',
                      )}
                      onClick={() => onSelect(rowKey)}
                    >
                      <ClientIcon
                        aria-hidden="true"
                        className={cn(
                          'mt-0.5 size-4 shrink-0',
                          isSelected ? 'text-accent-foreground' : 'text-muted-foreground',
                        )}
                      />
                      <span className="min-w-0">
                        <span
                          className="block truncate text-sm font-semibold"
                          title={session.title}
                        >
                          {session.title}
                        </span>
                        <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                          <SessionActivityStatus status={session.status} />
                          {context?.limit ? (
                            <span className="tabular-nums">
                              {t('session-activity.context-percent', {
                                percent: percent.format(context.used / context.limit),
                              })}
                            </span>
                          ) : null}
                        </span>
                        <span
                          className="text-muted-foreground block truncate text-xs"
                          title={session.workspacePath ?? undefined}
                        >
                          {t(`session-activity.client-${session.client}`)}
                          {workspace && ` · ${workspace}`}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
