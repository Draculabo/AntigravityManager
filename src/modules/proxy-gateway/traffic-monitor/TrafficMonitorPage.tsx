import { TrafficMonitorHeader } from './components/TrafficMonitorHeader';
import { TrafficSearchForm } from './components/TrafficSearchForm';
import { TrafficRefreshControls } from './components/TrafficRefreshControls';
import { TrafficRequestActivity } from './components/TrafficRequestActivity';
import { TrafficRequestCsvAction } from './components/TrafficRequestCsvAction';
import { AuditClientSchema } from '../audit/audit-client-identity';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FeedbackState } from '@/components/ui/feedback-state';
import { Input } from '@/components/ui/input';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ipc } from '@/ipc/manager';
import { useCloudAccounts } from '@/modules/cloud-account/hooks/useCloudAccounts';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import type { TrafficClass } from '@/modules/proxy-gateway/audit/traffic-classifier';
import type { TrafficAuditListInput } from '@/modules/proxy-gateway/audit/traffic-audit.types';

import { TrafficTable } from './components/TrafficTable';
import { TrafficClearControls } from './components/TrafficClearControls';
import { TrafficSessionFilter } from './components/TrafficSessionFilter';
import { TrafficUserTokenFilter } from './components/TrafficUserTokenFilter';
import { TrafficDetailDialog } from './TrafficDetailDialog';
import { dateBoundary, toLocalDate } from './traffic-date-range';
import { localClientLabel, localClients, type LocalClient } from './native-traffic-data';
import { TrafficSourceContext, useTrafficSource, type TrafficOrigin } from './traffic-source';

const PAGE_SIZE = 50;
type MonitorTab = TrafficClass;
type StatusMode = NonNullable<TrafficAuditListInput['statusMode']>;
type Modality = NonNullable<TrafficAuditListInput['modality']>;

function AccountOption({
  account,
  fallback,
}: {
  account: CloudAccountView | undefined;
  fallback: string;
}) {
  if (!account) {
    return <span className="truncate">{fallback}</span>;
  }

  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar data-testid={`traffic-account-avatar-${account.id}`} className="h-5 w-5 border">
        {account.avatar_url && <AvatarImage src={account.avatar_url} alt="" />}
        <AvatarFallback className="text-[9px] font-medium">
          {account.email.slice(0, 1).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <span className="truncate">{account.email}</span>
    </span>
  );
}

export interface TrafficFilters {
  sessionId?: string;
  tokenId?: string;
  accountId?: string;
  attemptAccountId?: string;
  attemptModel?: string;
  client?: TrafficAuditListInput['client'];
  localClient?: LocalClient;
  protocol?: string;
  from?: number;
  modelFamily?: string;
  modality?: Modality;
  page: number;
  search: string;
  status?: number;
  statusMode?: StatusMode;
  tab: MonitorTab;
  to?: number;
  usageAsOf?: number;
  usageState?: TrafficAuditListInput['usageState'];
}

interface TrafficMonitorPageProps {
  showHeader?: boolean;
  initialSessionId?: string;
  initialTokenId?: string;
  initialPage?: number;
  initialAccountId?: string;
  initialAttemptAccountId?: string;
  initialAttemptModel?: string;
  initialClient?: TrafficAuditListInput['client'];
  initialLocalClient?: LocalClient;
  initialProtocol?: string;
  initialModelFamily?: string;
  initialModality?: Modality;
  initialStatus?: number;
  initialStatusMode?: StatusMode;
  initialSearch?: string;
  initialTab?: MonitorTab;
  initialFrom?: number;
  initialTo?: number;
  initialUsageAsOf?: number;
  initialUsageState?: TrafficAuditListInput['usageState'];
  onFiltersChange?: (filters: TrafficFilters) => void;
}

export function TrafficMonitorPage({
  showHeader = true,
  initialSessionId: sessionId,
  initialTokenId: tokenId,
  initialAccountId: accountId,
  initialAttemptAccountId: attemptAccountId,
  initialAttemptModel: attemptModel,
  initialClient: client,
  initialLocalClient: localClient,
  initialProtocol: protocol,
  initialModelFamily: modelFamily,
  initialModality: modality,
  initialPage: page = 0,
  initialSearch: search = '',
  initialTab: tab = 'model',
  initialStatus: status,
  initialStatusMode: statusMode,
  initialFrom: from,
  initialTo: to,
  initialUsageAsOf: usageAsOf,
  initialUsageState: usageState,
  onFiltersChange,
}: TrafficMonitorPageProps) {
  const { t } = useTranslation();
  const traffic = useTrafficSource();
  const { data: cloudAccounts = [] } = useCloudAccounts();
  const [selected, setSelected] = useState<{ id: string; origin: TrafficOrigin } | null>(null);
  const selectedId = selected?.id ?? null;
  const [refreshControlsKey, setRefreshControlsKey] = useState(0);
  const [includeCredentials, setIncludeCredentials] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState('');

  const copyCurl = async (id: string, attemptId?: string) => {
    try {
      await ipc.client.gateway.auditCopyCurl({
        id,
        attemptId,
        includeCredentials: !attemptId && includeCredentials,
      });
      setCopyFeedback(t('traffic.curl-copied'));
    } catch (error) {
      setCopyFeedback(error instanceof Error ? error.message : t('traffic.curl-copy-failed'));
    }
  };

  const updateFilters = (next: Partial<TrafficFilters>) => {
    const filters = {
      sessionId,
      tokenId,
      accountId,
      attemptAccountId,
      attemptModel,
      client,
      localClient,
      protocol,
      from,
      modelFamily,
      modality,
      page,
      search,
      status,
      statusMode,
      tab,
      to,
      usageAsOf,
      usageState,
      ...next,
    };
    onFiltersChange?.(filters);
  };

  const requestFilters = {
    search: search || undefined,
    sessionId,
    ...(tab === 'model' && tokenId && { tokenId }),
    accountId: tab === 'model' ? accountId : undefined,
    ...(tab === 'model' && attemptAccountId && { attemptAccountId }),
    ...(tab === 'model' && attemptModel && { attemptModel }),
    ...(tab === 'model' && usageAsOf !== undefined && { usageAsOf }),
    ...(tab === 'model' && usageState && { usageState }),
    ...(tab === 'model' && client && { client }),
    ...(tab === 'model' && protocol && { protocol }),
    modelFamily: tab === 'model' ? modelFamily : undefined,
    modality: tab === 'model' ? modality : undefined,
    statusMode,
    status,
    from,
    to,
  };
  const listInput: TrafficAuditListInput = {
    ...requestFilters,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
    trafficClass: tab,
  };
  const list = useQuery({
    queryKey: [
      traffic.source,
      'traffic-list',
      tab,
      page,
      search,
      from,
      to,
      accountId,
      attemptAccountId,
      attemptModel,
      client,
      localClient,
      protocol,
      usageAsOf,
      usageState,
      modelFamily,
      modality,
      statusMode,
      status,
      sessionId,
      tokenId,
    ],
    queryFn: () => traffic.list(listInput, localClient),
    refetchInterval: page === 0 && !selectedId ? (traffic.local ? 30_000 : 5_000) : false,
  });
  const filterOptions = useQuery({
    enabled: tab === 'model',
    queryKey: [traffic.source, 'audit-filter-options'],
    queryFn: traffic.filterOptions,
    refetchInterval: 30_000,
  });

  const hasActiveDrilldown =
    tab === 'model' &&
    Boolean(
      protocol ||
      usageState === 'retried' ||
      usageState === 'failed' ||
      attemptAccountId ||
      attemptModel,
    );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {showHeader && <TrafficMonitorHeader />}

      <div className="mx-auto w-full px-4 pt-3 pb-2 lg:px-6">
        <div className="bg-card border-border rounded-lg border">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
            <div className="bg-muted/70 border-border/60 flex max-w-full flex-wrap rounded-lg border p-0.5">
              {(
                [
                  ['model', t('traffic.model')],
                  ['auxiliary', t('traffic.auxiliary')],
                  ['ipc', t('traffic.ipc')],
                  ['system', t('traffic.system')],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={traffic.local && value !== 'model'}
                  aria-pressed={tab === value}
                  className={`focus-visible:ring-ring cursor-default rounded-md px-3 py-1.5 text-xs font-medium outline-none focus-visible:ring-2 ${tab === value ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}
                  onClick={() => {
                    updateFilters({ page: 0, tab: value });
                    setRefreshControlsKey((key) => key + 1);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <TrafficSearchForm
              key={search}
              search={search}
              onSubmit={(value) => updateFilters({ page: 0, search: value })}
            />
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="text-muted-foreground flex items-center gap-1.5">
                {t('traffic.date-from')}
                <Input
                  type="date"
                  className="bg-background h-9 w-36 text-xs"
                  value={toLocalDate(from)}
                  max={toLocalDate(to)}
                  onChange={(event) =>
                    updateFilters({
                      page: 0,
                      from: dateBoundary(event.target.value, false),
                      usageAsOf: undefined,
                    })
                  }
                />
              </label>
              <label className="text-muted-foreground flex items-center gap-1.5">
                {t('traffic.date-to')}
                <Input
                  type="date"
                  className="bg-background h-9 w-36 text-xs"
                  value={toLocalDate(to)}
                  min={toLocalDate(from)}
                  onChange={(event) =>
                    updateFilters({
                      page: 0,
                      to: dateBoundary(event.target.value, true),
                      usageAsOf: undefined,
                    })
                  }
                />
              </label>
            </div>
            <div className="ms-auto flex flex-wrap items-center gap-2">
              <TrafficRefreshControls
                key={`${tab}:${refreshControlsKey}`}
                tab={tab}
                page={page}
                selectedId={selectedId}
              />
              {traffic.source === 'gateway' && (
                <details className="group relative">
                  <summary className="bg-card border-border hover:bg-muted/50 focus-visible:ring-ring text-muted-foreground flex h-9 cursor-default list-none items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-none">
                    {t('traffic.usage-request-actions')}{' '}
                    <ChevronDown className="size-3 group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="bg-popover border-border relative z-20 mt-1 flex flex-wrap items-center gap-3 rounded-xl border p-3 shadow-md lg:absolute lg:end-0 lg:w-80">
                    {tab !== 'ipc' && (
                      <label
                        className="flex items-center gap-2 text-xs"
                        title={t('traffic.credential-warning')}
                      >
                        <input
                          type="checkbox"
                          checked={includeCredentials}
                          onChange={(event) => setIncludeCredentials(event.target.checked)}
                        />
                        {t('traffic.include-current-credential')}
                      </label>
                    )}
                    <TrafficClearControls tab={tab} />
                  </div>
                </details>
              )}
            </div>
          </div>

          <div className="border-border/70 bg-muted/20 flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-3 py-2 text-xs">
            {!traffic.local && tab === 'model' && (
              <TrafficUserTokenFilter
                tokenId={tokenId}
                onApply={(value) => updateFilters({ page: 0, tokenId: value })}
              />
            )}
            {tab === 'model' && (
              <label className="text-muted-foreground flex items-center gap-1.5">
                {t('traffic.usage-client')}
                <select
                  className="bg-card border-border text-foreground focus-visible:ring-ring h-8 rounded-md border px-2 focus-visible:ring-2 focus-visible:outline-none"
                  value={localClient ?? client ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    updateFilters({
                      page: 0,
                      localClient: localClients.find((item) => item === value),
                      client: AuditClientSchema.safeParse(value).data,
                    });
                  }}
                >
                  <option value="">{t('traffic.usage-all-clients')}</option>
                  {(!traffic.local ? AuditClientSchema.options : []).map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                  {(traffic.source !== 'gateway' ? localClients : []).map((name) => (
                    <option key={name} value={name}>
                      {t(localClientLabel(name))}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <TrafficSessionFilter
              key={sessionId ?? ''}
              sessionId={sessionId}
              from={from}
              to={usageAsOf === undefined ? to : Math.min(to ?? usageAsOf, usageAsOf)}
              onApply={(value) => updateFilters({ page: 0, sessionId: value })}
            />
            {tab === 'model' && (
              <>
                <div className="text-muted-foreground flex items-center gap-1.5">
                  <span>{t('traffic.account')}</span>
                  <Select
                    disabled={traffic.local}
                    value={accountId ?? 'all'}
                    onValueChange={(value) =>
                      updateFilters({ accountId: value === 'all' ? undefined : value, page: 0 })
                    }
                  >
                    <SelectTrigger
                      aria-label={t('traffic.account')}
                      className="bg-card border-border h-8 w-52 max-w-full px-2 text-xs sm:w-56"
                    >
                      <SelectValue placeholder={t('traffic.all-accounts')}>
                        {accountId ? (
                          <AccountOption
                            account={cloudAccounts.find((account) => account.id === accountId)}
                            fallback={t('traffic.unknown')}
                          />
                        ) : (
                          t('traffic.all-accounts')
                        )}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t('traffic.all-accounts')}</SelectItem>
                      {filterOptions.data?.accountIds
                        ?.filter((id) => Boolean(id && typeof id === 'string' && id.trim() !== ''))
                        .map((id) => (
                          <SelectItem
                            key={id}
                            value={id}
                            textValue={
                              cloudAccounts.find((account) => account.id === id)?.email ??
                              t('traffic.unknown')
                            }
                          >
                            <AccountOption
                              account={cloudAccounts.find((account) => account.id === id)}
                              fallback={t('traffic.unknown')}
                            />
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <label className="text-muted-foreground flex items-center gap-1.5">
                  {t('traffic.model-family')}
                  <select
                    aria-label={t('traffic.model-family')}
                    className="bg-card border-border text-foreground focus-visible:ring-ring h-8 max-w-52 rounded-md border px-2 focus-visible:ring-2 focus-visible:outline-none"
                    value={modelFamily ?? ''}
                    onChange={(event) =>
                      updateFilters({ modelFamily: event.target.value || undefined, page: 0 })
                    }
                  >
                    <option value="">{t('traffic.all-model-families')}</option>
                    {filterOptions.data?.modelFamilies.map((family) => (
                      <option key={family} value={family}>
                        {family}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-muted-foreground flex items-center gap-1.5">
                  {t('traffic.output-type')}
                  <select
                    aria-label={t('traffic.output-type')}
                    disabled={traffic.local}
                    className="bg-card border-border text-foreground focus-visible:ring-ring h-8 rounded-md border px-2 focus-visible:ring-2 focus-visible:outline-none"
                    value={modality ?? ''}
                    onChange={(event) =>
                      updateFilters({
                        modality: (event.target.value || undefined) as Modality | undefined,
                        page: 0,
                      })
                    }
                  >
                    <option value="">{t('traffic.all-output-types')}</option>
                    <option value="text">{t('traffic.text-output')}</option>
                    <option value="image">{t('traffic.image-output')}</option>
                    <option value="none">{t('traffic.no-visible-output')}</option>
                    <option value="unknown">{t('traffic.unknown')}</option>
                  </select>
                </label>
              </>
            )}
            <label className="text-muted-foreground flex items-center gap-1.5">
              {t('traffic.status')}
              <select
                aria-label={t('traffic.status')}
                disabled={traffic.local}
                className="bg-card border-border text-foreground focus-visible:ring-ring h-8 rounded-md border px-2 focus-visible:ring-2 focus-visible:outline-none"
                value={statusMode ?? 'all'}
                onChange={(event) =>
                  updateFilters({
                    statusMode: event.target.value as StatusMode,
                    status: undefined,
                    page: 0,
                  })
                }
              >
                <option value="all">{t('traffic.all-statuses')}</option>
                {(['1xx', '2xx', '3xx', '4xx', '5xx'] as const).map((group) => (
                  <option key={group} value={group}>
                    {group}
                  </option>
                ))}
                <option value="exact">{t('traffic.exact-status')}</option>
                <option value="unfinished">{t('traffic.unfinished')}</option>
                <option value="no-status">{t('traffic.no-status')}</option>
              </select>
            </label>
            {statusMode === 'exact' && (
              <Input
                aria-label={t('traffic.exact-status')}
                type="number"
                min={0}
                max={599}
                className="bg-card h-8 w-24 text-xs"
                placeholder="200"
                value={status ?? ''}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  updateFilters({
                    status:
                      event.target.value && Number.isInteger(next) && next >= 0 && next <= 599
                        ? next
                        : undefined,
                    page: 0,
                  });
                }}
              />
            )}
          </div>

          {hasActiveDrilldown && (
            <div className="border-border/60 flex flex-wrap items-center gap-1.5 border-t px-3 py-2 text-xs">
              {protocol && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => updateFilters({ page: 0, protocol: undefined })}
                >
                  {t('traffic.usage-protocol-filter', { value: protocol })}
                  <X aria-hidden="true" />
                </Button>
              )}
              {(usageState === 'retried' || usageState === 'failed') && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => updateFilters({ page: 0, usageState: 'all' })}
                >
                  {t(`traffic.usage-only-${usageState}`)}
                  <X aria-hidden="true" />
                </Button>
              )}
              {attemptAccountId && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => updateFilters({ page: 0, attemptAccountId: undefined })}
                >
                  {t('traffic.usage-attempt-account-filter', {
                    account:
                      cloudAccounts.find((account) => account.id === attemptAccountId)?.email ??
                      attemptAccountId,
                  })}
                  <X aria-hidden="true" />
                </Button>
              )}
              {attemptModel && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => updateFilters({ page: 0, attemptModel: undefined })}
                >
                  {t('traffic.usage-attempt-model-filter', { model: attemptModel })}
                  <X aria-hidden="true" />
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {tab === 'model' && (
        <div className="px-4 pb-2 lg:px-6">
          <TrafficRequestActivity filters={requestFilters} localClient={localClient} />
        </div>
      )}

      {includeCredentials && (
        <div
          role="alert"
          className="bg-destructive/10 text-destructive border-destructive/20 border-y px-6 py-2 text-xs"
        >
          {t('traffic.credential-warning')}
        </div>
      )}

      {copyFeedback && (
        <div role="status" className="border-border border-b px-6 py-2 text-xs">
          {copyFeedback}
        </div>
      )}

      {list.isError && list.data && (
        <div
          role="alert"
          className="bg-warning-soft text-warning border-warning-border flex flex-wrap items-center justify-between gap-2 border-y px-6 py-2 text-xs"
        >
          <span>{t('traffic.refresh-failed')}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={list.isFetching}
            onClick={() => {
              list.refetch();
            }}
          >
            {t('action.retry')}
          </Button>
        </div>
      )}
      {list.isError && !list.data ? (
        <FeedbackState
          kind="error"
          title={t('traffic.load-failed')}
          description={t('traffic.load-failed-description')}
          className="min-h-0 flex-1"
        >
          <Button
            variant="outline"
            disabled={list.isFetching}
            onClick={() => {
              list.refetch();
            }}
          >
            {t('action.retry')}
          </Button>
        </FeedbackState>
      ) : (
        <TrafficTable
          items={list.data?.items ?? []}
          loading={list.isLoading}
          tab={tab}
          onOpen={(id, native = traffic.local) =>
            setSelected({ id, origin: native ? 'native' : 'gateway' })
          }
          onCopyCurl={
            traffic.local
              ? undefined
              : (id) => {
                  copyCurl(id);
                }
          }
        />
      )}

      <footer className="border-border/60 mx-auto flex w-full shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t px-4 py-2.5 lg:px-6">
        {tab !== 'system' && (
          <TrafficRequestCsvAction
            input={listInput}
            disabled={!list.data?.total}
            localClient={localClient}
          />
        )}
        <span className="text-muted-foreground text-xs tabular-nums">
          {t('traffic.total', { count: list.data?.total ?? 0, page: page + 1 })}
        </span>
        <div className="flex gap-1">
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('traffic.usage-previous-page')}
            disabled={page === 0}
            onClick={() => updateFilters({ page: Math.max(0, page - 1) })}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('traffic.usage-next-page')}
            disabled={(page + 1) * PAGE_SIZE >= (list.data?.total ?? 0)}
            onClick={() => updateFilters({ page: page + 1 })}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </footer>

      <TrafficSourceContext.Provider value={selected?.origin ?? traffic.source}>
        <TrafficDetailDialog
          id={selectedId}
          onOpenChange={(open) => !open && setSelected(null)}
          onCopyCurl={(id, attemptId) => {
            copyCurl(id, attemptId);
          }}
          includeCredentials={includeCredentials}
        />
      </TrafficSourceContext.Provider>
    </div>
  );
}
