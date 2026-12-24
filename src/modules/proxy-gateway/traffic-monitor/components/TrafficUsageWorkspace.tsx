import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addDays, differenceInCalendarDays, startOfDay, subDays } from 'date-fns';
import { ArrowUpRight, ChevronDown, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { FeedbackState } from '@/components/ui/feedback-state';
import { Input } from '@/components/ui/input';
import { localClientLabel, localClients, type LocalClient } from '../native-traffic-data';
import { TrafficSourceContext, useTrafficSource, type TrafficOrigin } from '../traffic-source';
import type { TrafficUsageResult } from '../combined-traffic-data';
import { ModelCost, TrafficModelFamilies } from './TrafficModelFamilies';
import { LocalTrafficBadge } from './LocalTrafficBadge';
import { useCloudAccounts } from '@/modules/cloud-account/renderer';
import type { TrafficAuditListInput } from '../../audit/traffic-audit.types';
import {
  USAGE_OVERVIEW_LIMIT,
  USAGE_SESSION_MAX_OFFSET,
  UsageOverviewInputSchema,
  UsageRankingSortSchema,
  UsageSeriesGroupSchema,
  type UsageOverviewInput,
} from '../../audit/usage-overview.schema';
import { dateBoundary, toLocalDate } from '../traffic-date-range';
import { shortGatewaySessionId } from '../format-audit-session-id';
import { TrafficUsageChart } from './TrafficUsageChart';
import { TrafficUsageAnalytics } from './TrafficUsageAnalytics';
import { TrafficSessionInspector } from './TrafficSessionInspector';
import { TrafficUsageMetrics } from './TrafficUsageMetrics';
import { scopeForSeries, TrafficUsageSeries } from './TrafficUsageSeries';
import { AuditClientSchema } from '../../audit/audit-client-identity';
import { scopedChatTools } from '../../connection-profiles/builtin-coding-tools';

export const TRAFFIC_VIEWS = ['overview', 'requests', 'sessions', 'context'] as const;
export type TrafficView = (typeof TRAFFIC_VIEWS)[number];
export interface UsageDrilldown {
  from: number;
  to: number;
  attemptAccountId?: string;
  attemptModel?: string;
  sessionId?: string;
  protocol?: string;
  client?: TrafficAuditListInput['client'];
  localClient?: LocalClient;
  origin?: TrafficOrigin;
  usageAsOf: number;
  usageState: NonNullable<TrafficAuditListInput['usageState']>;
}

type Period = 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom';
type Ranking = 'accounts' | 'models' | 'sessions' | 'clients';

const periods: Period[] = ['today', 'yesterday', 'week', 'month', 'all', 'custom'];
const clientNames = new Map<string, string>([
  ['claude-code', 'Claude Code'],
  ['codex', 'Codex'],
  ['opencode', 'OpenCode'],
  ['gemini-cli', 'Gemini CLI'],
  ['antigravity', 'Antigravity'],
  ['curl', 'curl'],
  ...scopedChatTools.map(({ id, name }) => [id, name] as const),
]);

function trafficOrigin(combined: boolean, native: boolean): TrafficOrigin | undefined {
  if (!combined) {
    return undefined;
  }
  return native ? 'native' : 'gateway';
}

function rangeFor(period: Period, start: string, end: string, today: number) {
  if (period === 'custom') {
    return { from: dateBoundary(start, false), to: dateBoundary(end, true) };
  }
  if (period === 'yesterday') {
    const date = toLocalDate(subDays(today, 1).getTime());
    return { from: dateBoundary(date, false), to: dateBoundary(date, true) };
  }
  const days = period === 'month' ? 29 : period === 'week' ? 6 : 0;
  return {
    from: period === 'all' ? 0 : startOfDay(subDays(today, days)).getTime(),
    to: startOfDay(addDays(today, 1)).getTime() - 1,
  };
}

export function TrafficUsageWorkspace({
  view,
  openRequests,
  openRequestHistory,
}: {
  view: TrafficView;
  openRequests: (drilldown: UsageDrilldown) => void;
  openRequestHistory: () => void;
}) {
  const { t, i18n } = useTranslation();
  const traffic = useTrafficSource();
  const [todayStart, setTodayStart] = useState(() => startOfDay(Date.now()).getTime());
  useEffect(() => {
    const delay = Math.max(0, startOfDay(addDays(todayStart, 1)).getTime() - Date.now());
    const timer = window.setTimeout(() => setTodayStart(startOfDay(Date.now()).getTime()), delay);
    return () => window.clearTimeout(timer);
  }, [todayStart]);
  const [period, setPeriod] = useState<Period>('week');
  const [start, setStart] = useState(() => toLocalDate(todayStart));
  const [end, setEnd] = useState(start);
  const [accountId, setAccountId] = useState('');
  const [sessionDraft, setSessionDraft] = useState('');
  const [sessionSearch, setSessionSearch] = useState('');
  const [sessionOffset, setSessionOffset] = useState(0);
  const [inspectedSession, setInspectedSession] = useState<{
    input: UsageOverviewInput & { sessionId: string };
    label: string;
    source: typeof traffic.source;
    origin?: TrafficOrigin;
  }>();
  const [sort, setSort] = useState<UsageOverviewInput['sort']>('tokens');
  const [seriesGroup, setSeriesGroup] = useState<NonNullable<UsageOverviewInput['seriesGroup']>>(
    UsageSeriesGroupSchema.options[0],
  );
  const activeGroup = traffic.local && seriesGroup !== 'clients' ? 'models' : seriesGroup;
  const { data: accounts = [] } = useCloudAccounts();
  const range = rangeFor(period, start, end, todayStart);
  const validCalendarRange =
    range.from !== undefined &&
    range.to !== undefined &&
    (period === 'all' || differenceInCalendarDays(range.to, range.from) < 31);
  const selected = UsageOverviewInputSchema.safeParse({
    ...(validCalendarRange && range),
    accountId: traffic.local ? undefined : accountId || undefined,
    prices: [],
    includeAnalytics: true,
    allRetained: period === 'all',
    sort,
    ...(view === 'overview' && { seriesGroup: activeGroup }),
    ...(view === 'sessions' && {
      sessionSearch: sessionSearch || undefined,
      sessionOffset,
    }),
    ...(view === 'context' && { sessionOffset: 0 }),
  });
  const usage = useQuery({
    enabled: view !== 'requests' && selected.success,
    queryKey: [traffic.source, 'usage-overview', selected.data],
    queryFn: () => traffic.overview(UsageOverviewInputSchema.parse(selected.data)),
    refetchInterval:
      period !== 'yesterday' && period !== 'custom' && !(view === 'sessions' && sessionSearch)
        ? 30_000
        : false,
    placeholderData: (previous, query) => {
      const previousInput =
        query?.queryKey[0] === traffic.source
          ? UsageOverviewInputSchema.safeParse(query.queryKey[2]).data
          : undefined;
      if (!previousInput || !selected.data) {
        return undefined;
      }
      const { seriesGroup: _previous, ...before } = previousInput;
      const { seriesGroup: _current, ...after } = selected.data;
      return JSON.stringify(before) === JSON.stringify(after) && previous
        ? { ...previous, series: undefined }
        : undefined;
    },
  });
  const today = toLocalDate(todayStart);
  function accountName(id: string) {
    return accounts.find((account) => account.id === id)?.email ?? id;
  }

  if (view === 'requests') {
    return null;
  }

  const data = usage.data;
  function drill(scope: Partial<UsageDrilldown> = {}) {
    if (data) {
      openRequests({
        from: data.from,
        to: data.to,
        usageAsOf: data.to,
        usageState: 'all',
        attemptAccountId: traffic.local ? undefined : accountId || undefined,
        ...scope,
      });
    }
  }
  const context = view === 'context';
  const totals = data?.totals;

  const tabIntro =
    view === 'sessions'
      ? t('traffic.usage-sessions-intro')
      : view === 'context'
        ? t('traffic.usage-context-intro')
        : undefined;
  const rangeActions = (
    <div className="flex flex-wrap justify-center gap-2">
      {period !== 'all' && (
        <Button
          variant="outline"
          onClick={() => {
            setPeriod('all');
            setSessionOffset(0);
          }}
        >
          {t('traffic.usage-show-all-history')}
        </Button>
      )}
      {!traffic.local && accountId && (
        <Button
          variant="outline"
          onClick={() => {
            setAccountId('');
            setSessionOffset(0);
          }}
        >
          {t('traffic.usage-all-accounts')}
        </Button>
      )}
      <Button variant="ghost" onClick={openRequestHistory}>
        {t('traffic.usage-open-request-history')}
      </Button>
    </div>
  );
  const headings = {
    overview: t('traffic.usage-overview'),
    sessions: t('traffic.usage-sessions'),
    context: t('traffic.usage-context'),
  };

  function ranking(kind: Ranking) {
    return (
      data && (
        <TrafficUsageRanking
          kind={kind}
          group={
            kind === 'clients'
              ? (data.analytics?.clients ?? { rows: [], truncated: false })
              : data[kind]
          }
          context={context}
          local={traffic.local}
          inspect={
            kind === 'sessions'
              ? (sessionId, label, native) =>
                  setInspectedSession({
                    input: {
                      from: data.from,
                      to: data.to,
                      observedThrough: data.to,
                      allRetained: period === 'all',
                      sessionId,
                      accountId: traffic.local ? undefined : accountId || undefined,
                      prices: [],
                    },
                    label,
                    source: traffic.source,
                    origin: trafficOrigin(traffic.combined, native),
                  })
              : undefined
          }
          labelFor={(key, native) => {
            if (kind === 'accounts') {
              return accountName(key);
            }
            return kind === 'clients' && native ? t(localClientLabel(key)) : key;
          }}
          open={(key, native) => {
            const origin = trafficOrigin(traffic.combined, native);
            if (kind === 'accounts') {
              drill({ attemptAccountId: key });
            } else if (kind === 'clients') {
              drill(clientScope(key));
            } else if (kind === 'models') {
              drill({ attemptModel: key, origin });
            } else {
              drill({ sessionId: key, origin });
            }
          }}
        />
      )
    );
  }

  const rankControl = (
    <label className="text-muted-foreground flex items-center gap-2 text-xs">
      {t('traffic.usage-sort-by')}
      <select
        className="bg-card border-border text-foreground focus-visible:ring-ring h-8 rounded-md border px-2 focus-visible:ring-2 focus-visible:outline-none"
        value={sort}
        onChange={(event) => {
          const result = UsageRankingSortSchema.safeParse(event.target.value);
          if (result.success) {
            setSort(result.data);
            setSessionOffset(0);
          }
        }}
      >
        {UsageRankingSortSchema.options.map((value) => (
          <option key={value} value={value}>
            {t(
              view === 'sessions' && value === 'name'
                ? 'traffic.usage-session-id'
                : `traffic.usage-sort-${value}`,
            )}
          </option>
        ))}
      </select>
    </label>
  );

  const showSideSummary =
    !context &&
    Boolean(
      totals &&
      (totals.failedRequests > 0 ||
        totals.retriedRequests > 0 ||
        totals.incompleteRequests > 0 ||
        data?.analytics),
    );
  const overviewNumber = new Intl.NumberFormat(i18n.language);

  return (
    <section
      className="min-h-0 min-w-0 flex-1 overflow-auto [scrollbar-gutter:stable]"
      aria-label={headings[view]}
    >
      <div className="mx-auto flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3 pb-2 lg:px-6">
        <div
          role="group"
          aria-label={t('traffic.usage-period')}
          className="bg-muted/70 border-border/70 flex max-w-full flex-wrap gap-0.5 rounded-lg border p-1"
        >
          {periods.map((value) => (
            <Button
              key={value}
              size="xs"
              variant="ghost"
              aria-pressed={period === value}
              className="text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground h-7 min-h-7 rounded-md px-2.5 text-xs aria-pressed:shadow-xs"
              onClick={() => {
                setPeriod(value);
                setSessionOffset(0);
              }}
            >
              {t(`traffic.usage-period-${value}`)}
            </Button>
          ))}
        </div>
        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-2">
              {t('traffic.date-from')}
              <Input
                type="date"
                className="bg-card h-9 w-36 text-xs"
                value={start}
                max={end || today}
                onChange={(event) => {
                  setStart(event.target.value);
                  setSessionOffset(0);
                }}
              />
            </label>
            <label className="flex items-center gap-2">
              {t('traffic.date-to')}
              <Input
                type="date"
                className="bg-card h-9 w-36 text-xs"
                value={end}
                min={start}
                max={today}
                onChange={(event) => {
                  setEnd(event.target.value);
                  setSessionOffset(0);
                }}
              />
            </label>
          </div>
        )}
        {!traffic.local && accounts.length > 0 && (
          <label className="flex min-w-0 items-center gap-2 text-xs">
            <span className="sr-only">{t('traffic.usage-account')}</span>
            <select
              className="bg-card border-border text-foreground focus-visible:ring-ring h-9 max-w-52 rounded-lg border px-2.5 focus-visible:ring-2 focus-visible:outline-none"
              value={accountId}
              onChange={(event) => {
                setAccountId(event.target.value);
                setSessionOffset(0);
              }}
            >
              <option value="">{t('traffic.usage-all-accounts')}</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.email}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="ms-auto flex items-center gap-2">
          {data && period !== 'custom' && period !== 'all' && (
            <span className="text-muted-foreground hidden text-xs tabular-nums sm:inline">
              {toLocalDate(data.from)} ~ {toLocalDate(data.to)}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 text-xs"
            aria-label={t('traffic.usage-refresh')}
            title={t('traffic.usage-refresh')}
            disabled={!selected.success || usage.isFetching}
            onClick={async () => {
              if (traffic.source !== 'gateway') {
                await traffic.invalidateLocal();
              }
              usage.refetch();
            }}
          >
            <RefreshCw
              className={`size-3.5 ${usage.isFetching ? 'motion-safe:animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">{t('traffic.refresh')}</span>
          </Button>
        </div>
      </div>
      {tabIntro && (
        <p className="text-muted-foreground mx-auto w-full px-4 pb-3 text-xs lg:px-6">{tabIntro}</p>
      )}
      {view === 'sessions' && (
        <form
          className="mx-auto flex w-full flex-wrap items-center gap-2 px-4 pb-3 lg:px-6"
          onSubmit={(event) => {
            event.preventDefault();
            setSessionSearch(sessionDraft.trim());
            setSessionOffset(0);
          }}
        >
          <Input
            type="search"
            className="h-8 max-w-72"
            value={sessionDraft}
            maxLength={512}
            aria-label={t(
              traffic.local ? 'traffic.usage-session-id' : 'traffic.usage-search-sessions',
            )}
            placeholder={t(
              traffic.local ? 'traffic.usage-session-id' : 'traffic.usage-search-sessions',
            )}
            onChange={(event) => setSessionDraft(event.target.value)}
          />
          <Button type="submit" variant="outline" size="xs">
            {t('traffic.usage-find')}
          </Button>
          <div className="ms-auto">{rankControl}</div>
        </form>
      )}
      {!selected.success ? (
        <FeedbackState kind="empty" title={t('traffic.usage-invalid-range')} />
      ) : usage.isError ? (
        <FeedbackState kind="error" title={t('traffic.usage-load-failed')}>
          <Button
            variant="outline"
            onClick={() => {
              usage.refetch();
            }}
          >
            {t('traffic.usage-refresh')}
          </Button>
        </FeedbackState>
      ) : !data || !totals ? (
        <FeedbackState kind="loading" title={t('traffic.usage-loading')} />
      ) : totals.requests === 0 ? (
        <FeedbackState
          kind="empty"
          title={t('traffic.usage-no-saved-model-requests')}
          description={t(
            traffic.local ? 'traffic.usage-native-description' : 'traffic.usage-empty-period-help',
          )}
        >
          {rangeActions}
        </FeedbackState>
      ) : (
        <div className="mx-auto flex w-full flex-col gap-3 px-4 pt-3 pb-6 lg:px-6">
          {view === 'sessions' ? (
            <>
              {data.sessions.rows.length > 0 ? (
                ranking('sessions')
              ) : (
                <FeedbackState
                  kind="empty"
                  title={t('traffic.usage-no-matching-sessions')}
                  description={
                    sessionSearch
                      ? traffic.local
                        ? undefined
                        : t('traffic.usage-session-search-empty')
                      : t('traffic.usage-session-id-missing')
                  }
                >
                  {sessionSearch ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setSessionDraft('');
                        setSessionSearch('');
                        setSessionOffset(0);
                      }}
                    >
                      {t('traffic.usage-clear-session-search')}
                    </Button>
                  ) : (
                    rangeActions
                  )}
                </FeedbackState>
              )}
              {(sessionOffset > 0 || data.sessions.truncated) && (
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={sessionOffset === 0}
                    onClick={() => setSessionOffset((offset) => offset - USAGE_OVERVIEW_LIMIT)}
                  >
                    {t('traffic.usage-previous-page')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={!data.sessions.truncated || sessionOffset >= USAGE_SESSION_MAX_OFFSET}
                    onClick={() => setSessionOffset((offset) => offset + USAGE_OVERVIEW_LIMIT)}
                  >
                    {t('traffic.usage-next-page')}
                  </Button>
                </div>
              )}
              {data.analytics && (
                <details className="group bg-card border-border rounded-lg border">
                  <summary className="hover:bg-muted/40 focus-visible:ring-ring flex cursor-default list-none items-center justify-between gap-2 rounded-lg px-4 py-3 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none">
                    <span>{t('traffic.advanced-diagnostics')}</span>
                    <ChevronDown
                      className="text-muted-foreground size-4 transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="border-border/70 border-t p-4">
                    <TrafficUsageAnalytics
                      data={data.analytics}
                      onOpenBucket={(from, to) =>
                        drill({ from: Math.max(from, data.from), to: Math.min(to, data.to) })
                      }
                    />
                  </div>
                </details>
              )}
            </>
          ) : (
            <>
              {context && totals.peakInputTokens === null && (
                <div className="bg-card border-border rounded-lg border px-4 py-3 text-xs">
                  <p className="font-medium">{t('traffic.usage-context-counters-missing')}</p>
                  <p className="text-muted-foreground mt-1">
                    {t('traffic.usage-context-counters-help')}
                  </p>
                  <Button size="xs" variant="outline" className="mt-2" onClick={() => drill()}>
                    {t('traffic.usage-view-requests')}
                  </Button>
                </div>
              )}
              <TrafficUsageMetrics
                totals={totals}
                context={context}
                drill={(usageState) => drill({ usageState })}
              />
              <p className="text-muted-foreground px-0.5 text-xs">
                {t(traffic.local ? 'traffic.usage-native-description' : 'traffic.usage-retained')}
              </p>
              <div
                className={
                  showSideSummary
                    ? 'grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]'
                    : 'min-w-0'
                }
              >
                <TrafficUsageChart
                  key={view}
                  data={data}
                  context={context}
                  overviewLayout
                  openBucket={(from, to) => drill({ from, to })}
                  openAll={() => drill()}
                />
                {showSideSummary && (
                  <aside
                    aria-label={t('traffic.usage-attribution')}
                    className="bg-card border-border flex min-w-0 flex-col gap-3 rounded-lg border p-4"
                  >
                    {data.analytics?.live && (
                      <div className="bg-muted/40 border-border/70 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-2.5 py-1.5 text-xs tabular-nums">
                        <span className="text-foreground font-medium">
                          {t('traffic.usage-live')}
                        </span>
                        <span className="text-muted-foreground">
                          {t('traffic.usage-live-active', { count: data.analytics.live.inFlight })}
                        </span>
                        <span className="text-muted-foreground">
                          {t('traffic.usage-live-last-minute', {
                            count: data.analytics.live.startedLastMinute,
                          })}
                        </span>
                      </div>
                    )}
                    {(totals.failedRequests > 0 ||
                      totals.retriedRequests > 0 ||
                      totals.incompleteRequests > 0) && (
                      <div className="space-y-1.5">
                        {totals.failedRequests > 0 && (
                          <button
                            type="button"
                            onClick={() => drill({ usageState: 'failed' })}
                            className="bg-destructive/10 border-destructive/20 hover:bg-destructive/15 focus-visible:ring-ring flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-start text-xs focus-visible:ring-2 focus-visible:outline-none"
                          >
                            <span className="text-destructive font-medium">
                              {t('traffic.usage-only-failed')}
                            </span>
                            <span className="text-destructive font-semibold tabular-nums">
                              {overviewNumber.format(totals.failedRequests)}
                            </span>
                          </button>
                        )}
                        {totals.retriedRequests > 0 && (
                          <button
                            type="button"
                            onClick={() => drill({ usageState: 'retried' })}
                            className="bg-warning-soft border-warning-border hover:bg-warning-soft/80 focus-visible:ring-ring flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-start text-xs focus-visible:ring-2 focus-visible:outline-none"
                          >
                            <span className="text-warning font-medium">
                              {t('traffic.usage-only-retried')}
                            </span>
                            <span className="text-warning font-semibold tabular-nums">
                              {overviewNumber.format(totals.retriedRequests)}
                            </span>
                          </button>
                        )}
                        {totals.incompleteRequests > 0 && (
                          <div className="bg-muted/40 border-border/70 text-muted-foreground flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs tabular-nums">
                            <span>
                              {t('traffic.usage-incomplete', { count: totals.incompleteRequests })}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                    {data.analytics && (
                      <div className="min-w-0 space-y-2.5">
                        <h2 className="text-foreground text-sm font-semibold">
                          {t('traffic.usage-attribution')}
                        </h2>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {(['clients', 'protocols'] as const).map((dimension) => (
                            <div key={dimension} className="min-w-0 space-y-1.5">
                              <h3 className="text-muted-foreground text-xs font-medium">
                                {t(`traffic.usage-${dimension}`)}
                              </h3>
                              <ul className="space-y-1.5 text-xs tabular-nums">
                                {data.analytics![dimension].rows.map((row) => {
                                  const { key, requests } = row;
                                  const native =
                                    dimension === 'clients' &&
                                    (traffic.local || ('local' in row && row.local === true));
                                  return (
                                    <li
                                      key={`${native ? 'native' : 'gateway'}:${key ?? ''}`}
                                      className="flex min-w-0 items-center justify-between gap-2"
                                    >
                                      {key ? (
                                        <button
                                          type="button"
                                          className="text-primary focus-visible:ring-ring flex min-w-0 items-center gap-1.5 rounded-sm text-start hover:underline focus-visible:ring-2 focus-visible:outline-none"
                                          onClick={() => {
                                            if (dimension === 'protocols') {
                                              drill({ protocol: key });
                                            } else if (traffic.local || native) {
                                              drill({
                                                ...clientScope(key),
                                                ...(traffic.combined && { origin: 'native' }),
                                              });
                                            } else {
                                              const parsed = AuditClientSchema.safeParse(key);
                                              if (parsed.success) {
                                                drill({ client: parsed.data });
                                              }
                                            }
                                          }}
                                        >
                                          <span className="truncate">
                                            {dimension === 'clients' && (traffic.local || native)
                                              ? t(localClientLabel(key))
                                              : key}
                                          </span>
                                          {native && <LocalTrafficBadge />}
                                        </button>
                                      ) : (
                                        <span className="text-muted-foreground truncate">
                                          {t('traffic.unknown')}
                                        </span>
                                      )}
                                      <span className="text-foreground shrink-0 font-medium">
                                        {overviewNumber.format(requests)}
                                      </span>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </aside>
                )}
              </div>
              {!context && <div className="flex justify-end pt-1">{rankControl}</div>}
              <div className="grid min-w-0 gap-4 lg:grid-cols-2">
                {ranking('models')}
                {context ? ranking('sessions') : ranking(traffic.local ? 'clients' : 'accounts')}
              </div>
              {!context && (
                <TrafficUsageSeries
                  group={activeGroup}
                  local={traffic.local}
                  setGroup={setSeriesGroup}
                  data={data}
                  pending={usage.isPlaceholderData}
                  labelFor={(key, native) =>
                    activeGroup === 'accounts'
                      ? accountName(key)
                      : native && activeGroup === 'clients'
                        ? t(localClientLabel(key))
                        : key
                  }
                  open={(key, from, to, native) => {
                    drill({
                      from,
                      to,
                      ...(traffic.combined && { origin: native ? 'native' : 'gateway' }),
                      ...(native && activeGroup === 'clients'
                        ? clientScope(key)
                        : scopeForSeries(activeGroup, key)),
                    });
                  }}
                />
              )}
              {data.analytics && !context && (
                <details className="group bg-card border-border rounded-lg border">
                  <summary className="hover:bg-muted/40 focus-visible:ring-ring flex cursor-default list-none items-center justify-between gap-2 rounded-lg px-4 py-3 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none">
                    <span>{t('traffic.advanced-diagnostics')}</span>
                    <ChevronDown
                      className="text-muted-foreground size-4 transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="border-border/70 border-t p-4">
                    <TrafficUsageAnalytics
                      data={data.analytics}
                      showLive={false}
                      showAttribution={false}
                      onOpenBucket={(from, to) =>
                        drill({ from: Math.max(from, data.from), to: Math.min(to, data.to) })
                      }
                      onOpenProtocol={(protocol) => drill({ protocol })}
                      onOpenClient={(key, native) => {
                        if (traffic.local || native) {
                          drill({
                            ...clientScope(key),
                            ...(traffic.combined && { origin: 'native' }),
                          });
                        } else {
                          const client = AuditClientSchema.safeParse(key);
                          if (client.success) {
                            drill({ client: client.data });
                          }
                        }
                      }}
                      clientLabel={(key, native) =>
                        traffic.local || native ? t(localClientLabel(key)) : key
                      }
                      local={traffic.local}
                    />
                  </div>
                </details>
              )}
            </>
          )}
          {view !== 'overview' && inspectedSession?.source === traffic.source && (
            <TrafficSourceContext.Provider value={inspectedSession.origin ?? traffic.source}>
              <TrafficSessionInspector
                key={`${inspectedSession.origin ?? traffic.source}:${inspectedSession.input.sessionId}:${inspectedSession.input.from}:${inspectedSession.input.to}:${view}`}
                input={inspectedSession.input}
                sessionLabel={inspectedSession.label}
                context={context}
                close={() => setInspectedSession(undefined)}
                openRequests={(from, to) =>
                  drill({
                    from,
                    to,
                    sessionId: inspectedSession.input.sessionId,
                    origin: inspectedSession.origin,
                    attemptAccountId: inspectedSession.input.accountId,
                    usageAsOf: inspectedSession.input.observedThrough,
                  })
                }
              />
            </TrafficSourceContext.Provider>
          )}
          {view === 'sessions' && (
            <p className="text-muted-foreground text-xs">
              {t(traffic.local ? 'traffic.usage-native-description' : 'traffic.usage-retained')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

type RankingRow = TrafficUsageResult['sessions']['rows'][number];

interface RankingOptions {
  kind: Ranking;
  labelFor: (key: string, local: boolean) => string;
  local?: boolean;
  open: (key: string, local: boolean) => void;
  context: boolean;
  inspect?: (key: string, label: string, local: boolean) => void;
}

function TrafficRankingRow({
  row,
  options,
  number,
  percentage,
}: {
  row: RankingRow;
  options: RankingOptions;
  number: Intl.NumberFormat;
  percentage: Intl.NumberFormat;
}) {
  const { t } = useTranslation();
  const { kind, local, context, labelFor, open, inspect } = options;
  const showSessionTitle = kind === 'sessions';
  const key = row.key;
  const native = local || row.local === true;
  const shortId = kind === 'sessions' && key ? shortGatewaySessionId(key) : undefined;
  let label = key === null ? t('traffic.usage-unattributed') : labelFor(key, native);
  if (shortId) {
    label = row.client
      ? `${clientNames.get(row.client) ?? row.client} · ${shortId}`
      : t('traffic.usage-session-label', { formatted: shortId });
  } else if (kind === 'sessions' && row.client && key) {
    label = `${clientNames.get(row.client) ?? row.client} · ${key}`;
  }
  const primary = showSessionTitle
    ? (row.title ?? t('traffic.usage-session-title-unavailable'))
    : label;
  const title = showSessionTitle ? row.title || key : label;
  const tokens = context ? row.peakInputTokens : row.inputTokens + row.outputTokens;
  let attemptsOrCache = '—';
  if (!context) {
    attemptsOrCache = number.format(row.attempts);
  } else if (row.cacheInputTokens) {
    attemptsOrCache = percentage.format(row.cacheReadTokens / row.cacheInputTokens);
  }
  return (
    <tr className="border-border/60 hover:bg-muted/35 border-t transition-colors">
      <th
        scope="row"
        className={
          showSessionTitle
            ? 'w-1/2 max-w-72 px-4 py-2.5 text-start font-medium'
            : 'max-w-60 px-4 py-2 text-start font-medium'
        }
      >
        {key === null ? (
          <span className="flex min-w-0 items-center gap-1.5">
            {label}
            {native && <LocalTrafficBadge />}
          </span>
        ) : (
          <button
            type="button"
            className="text-primary focus-visible:outline-ring flex max-w-full items-center gap-1 rounded-sm hover:underline"
            title={title ?? undefined}
            onClick={() => open(key, native)}
          >
            <span className="truncate">{primary}</span>
            {native && <LocalTrafficBadge />}
            <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />
          </button>
        )}
        {showSessionTitle && key && (
          <div className="text-muted-foreground mt-0.5 truncate font-normal" title={key}>
            {label}
          </div>
        )}
      </th>
      <td className="px-3 py-2 text-end">{number.format(row.requests)}</td>
      <td className="px-3 py-2 text-end">{tokens === null ? '—' : number.format(tokens)}</td>
      {kind === 'models' && context && (
        <td className="px-3 py-2 text-end">
          {row.contextWindow ? number.format(row.contextWindow) : '—'}
          {row.contextWindow && row.peakInputTokens !== null && (
            <span className="text-muted-foreground ms-1 whitespace-nowrap">
              ({percentage.format(row.peakInputTokens / row.contextWindow)})
            </span>
          )}
        </td>
      )}
      <td className="px-3 py-2 text-end">{attemptsOrCache}</td>
      {kind === 'models' && !context && (
        <td className="px-3 py-2 text-end">
          <ModelCost rows={[row]} />
        </td>
      )}
      {inspect && (
        <td className="px-3 py-2 text-end">
          {key && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => inspect(key, row.title ?? label, native)}
            >
              {t('traffic.usage-inspect-session')}
            </Button>
          )}
        </td>
      )}
    </tr>
  );
}

function TrafficUsageRanking({
  group,
  ...options
}: RankingOptions & { group: TrafficUsageResult['sessions'] }) {
  const { kind, context, inspect, local = false } = options;
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const number = new Intl.NumberFormat(i18n.language);
  const percentage = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const titles = {
    accounts: t('traffic.usage-by-account'),
    models: t('traffic.usage-by-model'),
    sessions: t('traffic.usage-by-session'),
    clients: t('traffic.usage-series-clients'),
  };
  const showWindow = context && kind === 'models';
  const showFamilies = kind === 'models' && !context;
  function renderRow(row: RankingRow) {
    return (
      <TrafficRankingRow
        key={`${local || row.local === true ? 'native' : 'gateway'}:${row.key ?? ''}`}
        row={row}
        options={options}
        number={number}
        percentage={percentage}
      />
    );
  }

  return (
    <section
      aria-labelledby={titleId}
      className="bg-card border-border min-w-0 overflow-hidden rounded-lg border"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <h2 id={titleId} className="text-sm font-semibold">
          {titles[kind]}
        </h2>
        <span className="text-muted-foreground text-xs tabular-nums">
          {number.format(group.rows.length)}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-start text-xs tabular-nums">
          <thead className="text-muted-foreground bg-muted/30 border-border/65 border-y">
            <tr>
              <th scope="col" className="px-4 py-2 text-start font-medium">
                {t(kind === 'sessions' ? 'traffic.usage-session' : 'traffic.usage-name')}
              </th>
              <th scope="col" className="px-3 py-2 text-end font-medium">
                {t('traffic.usage-requests')}
              </th>
              <th scope="col" className="px-3 py-2 text-end font-medium">
                {t(context ? 'traffic.usage-peak-input' : 'traffic.usage-observed-tokens')}
              </th>
              {showWindow && (
                <th scope="col" className="px-3 py-2 text-end font-medium">
                  {t('traffic.usage-window')}
                </th>
              )}
              <th scope="col" className="px-3 py-2 text-end font-medium">
                {t(context ? 'traffic.usage-cache-rate' : 'traffic.usage-attempts')}
              </th>
              {showFamilies && (
                <th scope="col" className="px-3 py-2 text-end font-medium">
                  {t('traffic.usage-api-cost')}
                </th>
              )}
              {inspect && (
                <th scope="col">
                  <span className="sr-only">{t('traffic.usage-session-inspector')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {showFamilies ? (
              <TrafficModelFamilies rows={group.rows} local={local} renderRow={renderRow} />
            ) : (
              group.rows.map(renderRow)
            )}
          </tbody>
        </table>
      </div>
      {group.truncated && kind !== 'sessions' && (
        <p className="text-muted-foreground border-t px-4 py-2 text-xs">
          {t('traffic.usage-rank-limit', { count: group.rows.length })}
        </p>
      )}
    </section>
  );
}

function clientScope(key: string | null) {
  return {
    localClient: localClients.find((client) => client === key),
  };
}
