import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { TrafficUsageRequestStateSchema } from '@/modules/proxy-gateway/audit/traffic-audit.types';
import { AuditClientSchema } from '@/modules/proxy-gateway/audit/audit-client-identity';
import {
  TrafficMonitorPage,
  type TrafficFilters,
} from '@/modules/proxy-gateway/traffic-monitor/TrafficMonitorPage';
import { TrafficMonitorHeader } from '@/modules/proxy-gateway/traffic-monitor/components/TrafficMonitorHeader';
import {
  TRAFFIC_VIEWS,
  TrafficUsageWorkspace,
  type UsageDrilldown,
} from '@/modules/proxy-gateway/traffic-monitor/components/TrafficUsageWorkspace';
import {
  localTrafficSnapshot,
  TrafficSourceContext,
} from '@/modules/proxy-gateway/traffic-monitor/traffic-source';
import { localClients } from '@/modules/proxy-gateway/traffic-monitor/native-traffic-data';

const trafficSource = z.enum(['combined', 'gateway', 'native']);

export const TrafficSearchSchema = z.object({
  sessionId: z.string().trim().min(1).max(512).optional().catch(undefined),
  tokenId: z.uuid().optional().catch(undefined),
  accountId: z.string().max(256).optional().catch(undefined),
  attemptAccountId: z.string().min(1).max(256).optional().catch(undefined),
  attemptModel: z.string().min(1).max(256).optional().catch(undefined),
  client: AuditClientSchema.optional().catch(undefined),
  protocol: z.string().min(1).max(64).optional().catch(undefined),
  source: trafficSource.optional().catch(undefined),
  localClient: z.enum(localClients).optional().catch(undefined),
  view: z
    .enum([...TRAFFIC_VIEWS, 'native'])
    .optional()
    .catch(undefined),
  usageAsOf: z.number().int().nonnegative().safe().optional().catch(undefined),
  usageState: TrafficUsageRequestStateSchema.optional().catch(undefined),
  page: z.coerce.number().int().nonnegative().catch(0),
  search: z.string().max(512).catch(''),
  tab: z.enum(['model', 'auxiliary', 'ipc', 'system']).catch('model'),
  modelFamily: z.string().max(256).optional().catch(undefined),
  modality: z.enum(['text', 'image', 'none', 'unknown']).optional().catch(undefined),
  statusMode: z
    .enum(['all', '1xx', '2xx', '3xx', '4xx', '5xx', 'exact', 'unfinished', 'no-status'])
    .optional()
    .catch(undefined),
  status: z.coerce.number().int().min(0).max(599).optional().catch(undefined),
  from: z.coerce.number().int().nonnegative().optional().catch(undefined),
  to: z.coerce.number().int().nonnegative().optional().catch(undefined),
});

function TrafficRoute() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const source = search.source ?? (search.view === 'native' ? 'native' : 'gateway');
  const local = source === 'native';
  const view =
    (search.view === 'native' ? undefined : search.view) ??
    (search.tab !== 'model' ||
    search.page ||
    search.search ||
    search.sessionId ||
    search.tokenId ||
    search.accountId ||
    search.attemptAccountId ||
    search.attemptModel ||
    search.client ||
    search.localClient ||
    search.protocol ||
    search.modelFamily ||
    search.modality ||
    search.statusMode ||
    search.usageState ||
    search.status !== undefined ||
    search.from !== undefined ||
    search.to !== undefined
      ? 'requests'
      : 'overview');
  const sourceParam = source === 'gateway' ? undefined : source;
  useEffect(() => {
    const timer = window.setTimeout(() => {
      queryClient.prefetchQuery(localTrafficSnapshot()).catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [queryClient]);
  const onFiltersChange = (filters: TrafficFilters) => {
    navigate({
      replace: true,
      search: {
        ...filters,
        ...(local
          ? {
              tab: search.tab,
              tokenId: search.tokenId,
              accountId: search.accountId,
              attemptAccountId: search.attemptAccountId,
              client: search.client,
              protocol: search.protocol,
              modality: search.modality,
              statusMode: search.statusMode,
              status: search.status,
            }
          : { localClient: source === 'combined' ? filters.localClient : search.localClient }),
        source: sourceParam,
        view: 'requests',
      },
    });
  };
  const openRequests = ({ origin, ...drilldown }: UsageDrilldown) => {
    navigate({
      search: {
        ...drilldown,
        source: origin === 'gateway' ? undefined : (origin ?? sourceParam),
        view: 'requests',
        page: 0,
        search: '',
        tab: 'model',
      },
    });
  };
  return (
    <TrafficSourceContext.Provider value={source}>
      <Tabs
        value={source}
        onValueChange={(value) => {
          const next = trafficSource.parse(value);
          navigate({
            search: { ...search, source: next === 'gateway' ? undefined : next, view, page: 0 },
          });
        }}
        className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[color-mix(in_oklab,var(--background)_40%,#f2f2f4)] dark:bg-[color-mix(in_oklab,var(--background)_94%,var(--card))]"
      >
        <TrafficMonitorHeader
          navigation={
            <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
              <TabsList aria-label={t('traffic.usage-source')} className="h-10 rounded-xl">
                {trafficSource.options.map((value) => (
                  <TabsTrigger key={value} value={value} className="h-8">
                    {t(`traffic.usage-source-${value}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
              <nav
                aria-label={t('traffic.title')}
                className="bg-foreground/[0.045] flex max-w-full flex-wrap justify-center gap-0.5 rounded-xl p-1 md:flex-nowrap"
              >
                {TRAFFIC_VIEWS.map((value) => (
                  <Button
                    key={value}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={view === value}
                    className="text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground h-8 min-h-8 px-3 font-medium aria-pressed:shadow-sm md:px-4"
                    onClick={() => {
                      if (view !== value) {
                        navigate({ search: { ...search, view: value } });
                      }
                    }}
                  >
                    {t(`traffic.usage-${value}`)}
                  </Button>
                ))}
              </nav>
            </div>
          }
        />
        <TabsContent
          value={source}
          className="mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <TrafficUsageWorkspace
            view={view}
            openRequests={openRequests}
            openRequestHistory={() => {
              navigate({
                search: {
                  source: sourceParam,
                  view: 'requests',
                  page: 0,
                  search: '',
                  tab: 'model',
                },
              });
            }}
          />
          {view === 'requests' && (
            <TrafficMonitorPage
              key={JSON.stringify(search)}
              showHeader={false}
              initialSessionId={search.sessionId}
              initialTokenId={local ? undefined : search.tokenId}
              initialAccountId={local ? undefined : search.accountId}
              initialAttemptAccountId={local ? undefined : search.attemptAccountId}
              initialAttemptModel={search.attemptModel}
              initialClient={
                local || (source === 'combined' && search.localClient) ? undefined : search.client
              }
              initialLocalClient={source !== 'gateway' ? search.localClient : undefined}
              initialProtocol={local ? undefined : search.protocol}
              initialPage={search.page}
              initialSearch={search.search}
              initialTab={local ? 'model' : search.tab}
              initialModelFamily={search.modelFamily}
              initialModality={local ? undefined : search.modality}
              initialStatusMode={local ? undefined : search.statusMode}
              initialStatus={local ? undefined : search.status}
              initialFrom={search.from}
              initialTo={search.to}
              initialUsageAsOf={search.usageAsOf}
              initialUsageState={
                local && search.usageState === 'retried' ? undefined : search.usageState
              }
              onFiltersChange={onFiltersChange}
            />
          )}
        </TabsContent>
      </Tabs>
    </TrafficSourceContext.Provider>
  );
}

export const Route = createFileRoute('/traffic')({
  component: TrafficRoute,
  validateSearch: TrafficSearchSchema,
});
