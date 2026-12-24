import { skipToken, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ipc } from '@/ipc/manager';
import {
  sessionActivityRefreshIntervalMs,
  SessionActivityDetailSchema,
  type SessionActivityDetail,
  type SessionActivityListPage,
  type SessionActivityRow,
  type SessionActivityOpenInput,
} from './contracts';
import { filterSessionActivity, initialSessionFilters, referenceKey } from './session-list-model';
import { SessionActivityList } from './components/SessionActivityList';
import { SelectedSessionPane } from './components/SelectedSessionPane';
import { SessionActivityStatus } from './components/SessionActivityStatus';

export function SessionActivityView({ showPageHeader = true }: { showPageHeader?: boolean }) {
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState(initialSessionFilters);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [streamedSessions, setStreamedSessions] = useState<SessionActivityRow[]>([]);
  const [streamStarted, setStreamStarted] = useState(false);
  const [scanInProgress, setScanInProgress] = useState(false);
  const [compactDetailOpen, setCompactDetailOpen] = useState(false);
  const compactBack = useRef<HTMLButtonElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const selectSession = useCallback((key: string) => {
    setSelectedKey(key);
    setCompactDetailOpen(true);
  }, []);
  const { number, percent, date } = useMemo(() => {
    const language = i18n.resolvedLanguage;
    return {
      number: new Intl.NumberFormat(language),
      percent: new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }),
      date: new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }),
    };
  }, [i18n.resolvedLanguage]);

  const activity = useQuery({
    queryKey: ['workspace-session-activity'],
    queryFn: async ({ signal }) => {
      setScanInProgress(true);
      const listPage = ipc.client.workspace.sessionActivity.listPage;
      if (!listPage) {
        try {
          const result = await ipc.client.workspace.sessionActivity.list();
          setStreamedSessions(result.sessions);
          setStreamStarted(true);
          return result;
        } finally {
          setScanInProgress(false);
        }
      }
      const sessions = new Map<string, SessionActivityRow>();
      let scanId: string | undefined;
      let index = 0;
      let initialComplete = false;
      let cancellation: Promise<SessionActivityListPage | void> | undefined;
      const cancelScan = () => {
        if (scanId && !cancellation) {
          cancellation = listPage({ scanId, index: 0, cancel: true }).catch(() => {
            console.warn('[Session Activity] Unable to release the session scan.');
          });
        }
        return cancellation;
      };
      signal.addEventListener('abort', cancelScan, { once: true });
      try {
        while (!signal.aborted) {
          const page = await listPage({ scanId, index });
          if (scanId && page.scanId !== scanId) {
            throw new Error('Session scan changed while reading activity.');
          }
          scanId = page.scanId;
          if (signal.aborted) {
            break;
          }
          if (page.index !== index) {
            throw new Error('Session scan returned an unexpected page.');
          }
          for (const session of page.sessions) {
            sessions.set(`${session.ref.storage}:${session.ref.id}`, session);
          }
          setStreamStarted(true);
          const complete = page.initialComplete || page.done;
          setScanInProgress(!complete);
          if (complete && (!initialComplete || page.sessions.length)) {
            setStreamedSessions([...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt));
          } else if (!complete) {
            setStreamedSessions((previous) => {
              const merged = new Map(previous.map((row) => [referenceKey(row.ref), row]));
              for (const row of page.sessions) {
                merged.set(referenceKey(row.ref), row);
              }
              return [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt);
            });
          }
          initialComplete = complete;
          if (page.done && !page.watching) {
            scanId = undefined;
            return { sessions: [...sessions.values()] };
          }
          index += 1;
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        throw new DOMException('Session scan cancelled.', 'AbortError');
      } finally {
        signal.removeEventListener('abort', cancelScan);
        await cancelScan();
        if (!signal.aborted) {
          setScanInProgress(false);
        }
      }
    },
    refetchInterval: sessionActivityRefreshIntervalMs,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: 'always',
  });
  const sessions = streamedSessions;
  const filtered = filterSessionActivity(sessions, filters);
  const { visible } = filtered;
  const selected = visible.find(({ ref }) => referenceKey(ref) === selectedKey) ?? visible[0];
  const detail = useInfiniteQuery({
    initialPageParam: 0,
    getNextPageParam: (page: SessionActivityDetail | null) => page?.nextTurn,
    queryKey: ['workspace-session-activity', selected?.ref],
    queryFn: selected
      ? async ({ pageParam }): Promise<SessionActivityDetail | null> =>
          SessionActivityDetailSchema.nullable().parse(
            await ipc.client.workspace.sessionActivity.detail(
              pageParam ? { ...selected.ref, beforeTurn: pageParam } : selected.ref,
            ),
          )
      : skipToken,
    refetchInterval: sessionActivityRefreshIntervalMs,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: 'always',
    gcTime: 0,
  });
  const newest = detail.data?.pages[0];
  const open = useMutation({
    mutationFn: (input: SessionActivityOpenInput) =>
      ipc.client.workspace.sessionActivity.open(input),
  });
  const selectedOpen =
    selected && open.variables && referenceKey(open.variables) === referenceKey(selected.ref);
  const waiting = sessions.filter(({ status }) => status === 'awaiting-confirmation').length;
  const running = sessions.filter(({ status }) => status === 'running').length;

  useEffect(() => {
    if (compactDetailOpen && compactBack.current?.getClientRects().length) {
      compactBack.current.focus();
    }
  }, [compactDetailOpen]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        {showPageHeader && <h1 className="text-page-title">{t('session-activity.title')}</h1>}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          {waiting > 0 && <SessionActivityStatus status="awaiting-confirmation" count={waiting} />}
          {running > 0 && <SessionActivityStatus status="running" count={running} />}
        </div>
      </div>

      {activity.isError && (
        <div
          role="status"
          className="border-warning-border bg-warning-soft text-warning flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2 text-sm"
        >
          {t('session-activity.list-error')}
          <Button type="button" size="sm" variant="outline" onClick={() => activity.refetch()}>
            {t('action.retry')}
          </Button>
        </div>
      )}
      {activity.isPending && !streamStarted && (
        <div role="status" className="bg-card rounded-xl border px-5 py-6 text-sm">
          <span className="text-muted-foreground">{t('session-activity.loading')}</span>
          <div aria-hidden="true" className="mt-5 grid gap-3">
            <div className="bg-muted h-3 w-40 rounded" />
            <div className="bg-muted h-3 w-24 rounded" />
          </div>
        </div>
      )}
      {scanInProgress && streamStarted && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('session-activity.loading')}
        </p>
      )}
      {streamStarted && !scanInProgress && sessions.length === 0 && (
        <p className="bg-card text-muted-foreground rounded-xl border px-5 py-8 text-sm">
          {t('session-activity.empty')}
        </p>
      )}

      {sessions.length > 0 && (
        <div className="bg-card grid min-w-0 overflow-hidden rounded-xl border shadow-sm lg:h-[max(27rem,calc(100vh-11rem))] lg:grid-cols-[minmax(15rem,18rem)_minmax(0,1fr)]">
          <SessionActivityList
            compactDetailOpen={compactDetailOpen}
            filtered={filtered}
            filters={filters}
            onFiltersChange={setFilters}
            onSelect={selectSession}
            selectedKey={selected && referenceKey(selected.ref)}
            selectedRow={selectedRow}
            number={number}
            percent={percent}
          />
          <SelectedSessionPane
            compactDetailOpen={compactDetailOpen}
            compactBack={compactBack}
            onBack={() => {
              setCompactDetailOpen(false);
              requestAnimationFrame(() => selectedRow.current?.focus());
            }}
            selected={selected}
            detail={
              newest && detail.data
                ? {
                    ...newest,
                    turns: detail.data.pages.toReversed().flatMap((page) => page?.turns ?? []),
                  }
                : newest
            }
            olderTurns={
              detail.hasNextPage ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={detail.isFetchingNextPage}
                  onClick={() => detail.fetchNextPage()}
                >
                  {t(
                    detail.isFetchingNextPage
                      ? 'session-activity.loading-older'
                      : 'session-activity.load-older',
                  )}
                </Button>
              ) : null
            }
            detailStatus={detail.status}
            onRetryDetails={() => {
              detail.refetch();
            }}
            onOpen={open.mutate}
            openPending={open.isPending}
            openResult={selectedOpen ? open.status : null}
            number={number}
            percent={percent}
            date={date}
          />
        </div>
      )}
    </div>
  );
}
