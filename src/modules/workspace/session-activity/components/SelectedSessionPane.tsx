import { ArrowLeft, ArrowUpRight, ChevronDown, FolderOpen, UserRound } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/shared/ui/utils';
import type {
  SessionActivityDetail,
  SessionActivityOpenInput,
  SessionActivityRow,
} from '../contracts';
import { referenceKey, workspaceLabel } from '../session-list-model';
import { SessionActivityDetailPanel } from './SessionActivityDetailPanel';
import { SessionActivityStatus } from './SessionActivityStatus';

interface SelectedSessionPaneProps {
  compactDetailOpen: boolean;
  compactBack: RefObject<HTMLButtonElement | null>;
  onBack: () => void;
  selected: SessionActivityRow | undefined;
  detail: SessionActivityDetail | null | undefined;
  olderTurns: ReactNode;
  detailStatus: 'pending' | 'error' | 'success';
  onRetryDetails: () => void;
  onOpen: (input: SessionActivityOpenInput) => void;
  openPending: boolean;
  openResult: 'idle' | 'pending' | 'error' | 'success' | null;
  number: Intl.NumberFormat;
  percent: Intl.NumberFormat;
  date: Intl.DateTimeFormat;
}

export function SelectedSessionPane({
  compactDetailOpen,
  compactBack,
  onBack,
  selected,
  detail,
  olderTurns,
  detailStatus,
  onRetryDetails,
  onOpen,
  openPending,
  openResult,
  number,
  percent,
  date,
}: SelectedSessionPaneProps) {
  const { t } = useTranslation();
  const workspace = selected ? workspaceLabel(selected) : null;
  return (
    <section
      aria-label={t('session-activity.details')}
      className={cn('min-h-0 min-w-0 flex-col lg:flex', compactDetailOpen ? 'flex' : 'hidden')}
    >
      <div className="px-3 pt-2 lg:hidden">
        <Button ref={compactBack} type="button" size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeft aria-hidden="true" className="size-4" />
          {t('session-activity.sessions')}
        </Button>
      </div>
      {selected && (
        <>
          <header className="border-border/60 shrink-0 border-b px-4 pt-3 pb-2.5 sm:px-6 lg:pt-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-48">
                <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <SessionActivityStatus status={selected.status} />
                  <span className="text-muted-foreground">
                    {t(`session-activity.client-${selected.client}`)}
                  </span>
                </div>
                <h2
                  className="line-clamp-2 text-lg leading-snug font-semibold break-words"
                  title={selected.title}
                >
                  {selected.title}
                </h2>
              </div>
              {selected.openAction === 'open-workspace' && selected.client === 'app-or-ide' ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="outline" size="sm" disabled={openPending}>
                      {t('session-activity.open-in-client')}
                      <ChevronDown aria-hidden="true" className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {(['app', 'ide'] as const).map((workspaceClient) => (
                      <DropdownMenuItem
                        key={workspaceClient}
                        onSelect={() => onOpen({ ...selected.ref, workspaceClient })}
                      >
                        {workspaceClient === 'app'
                          ? t('session-activity.client-app')
                          : t('session-activity.open-ide-workspace')}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                selected.openAction && (
                  <Button
                    type="button"
                    variant={selected.status === 'awaiting-confirmation' ? 'default' : 'outline'}
                    size="sm"
                    disabled={openPending}
                    onClick={() => onOpen(selected.ref)}
                  >
                    {t(`session-activity.${selected.openAction}`)}
                    <ArrowUpRight aria-hidden="true" className="size-4" />
                  </Button>
                )
              )}
            </div>
            <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {workspace && (
                <span
                  className="inline-flex min-w-0 items-center gap-1.5"
                  title={selected.workspacePath ?? undefined}
                >
                  <FolderOpen aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{workspace}</span>
                </span>
              )}
              {selected.account && (
                <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5">
                  <UserRound aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="break-all">{selected.account}</span>
                  {selected.accountSource === 'last-login' && (
                    <span className="bg-muted rounded px-1.5 py-0.5 font-medium">
                      {t('session-activity.last-login')}
                    </span>
                  )}
                </span>
              )}
              <time dateTime={new Date(selected.updatedAt).toISOString()}>
                {date.format(selected.updatedAt)}
              </time>
            </div>
            {(openResult === 'error' || openResult === 'success') && (
              <p
                role="status"
                className={cn(
                  'mt-2 text-sm',
                  openResult === 'error' ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {t(
                  openResult === 'error'
                    ? 'session-activity.open-error'
                    : 'session-activity.open-requested',
                )}
              </p>
            )}
          </header>
          {detailStatus === 'pending' && (
            <p role="status" className="text-muted-foreground border-t px-6 py-4 text-sm">
              {t('session-activity.loading-details')}
            </p>
          )}
          {detailStatus === 'error' && (
            <div
              role="status"
              className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-6 py-4 text-sm"
            >
              {t('session-activity.detail-error')}
              <Button type="button" variant="outline" size="sm" onClick={onRetryDetails}>
                {t('action.retry')}
              </Button>
            </div>
          )}
          {detailStatus === 'success' && detail === null && (
            <p className="text-muted-foreground border-t px-6 py-4 text-sm">
              {t('session-activity.source-unavailable')}
            </p>
          )}
          {detail && (
            <SessionActivityDetailPanel
              key={referenceKey(selected.ref)}
              detail={detail}
              olderTurns={olderTurns}
              number={number}
              percent={percent}
            />
          )}
        </>
      )}
      {!selected && (
        <p className="text-muted-foreground px-5 py-9 text-sm">
          {t('session-activity.no-matches')}
        </p>
      )}
    </section>
  );
}
