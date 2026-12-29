import { TriangleAlert } from 'lucide-react';
import { AccountWarmupBar } from './AccountWarmupBar';
import { WeeklyBoostPanel } from './WeeklyBoostPanel';
import {
  AccountSelectionProvider,
  useAccountSelectionStore,
} from '../stores/AccountSelectionProvider';
import { useCloudAccountBatchActions } from '../hooks/useCloudAccountBatchActions';
import {
  useCloudAccounts,
  useWeeklyWarmupConfig,
  useRefreshQuota,
  useDeleteCloudAccount,
  useSwitchCloudAccount,
  useAutoSwitchEnabled,
  useSetAutoSwitchEnabled,
  useForcePollCloudMonitor,
} from '@/modules/cloud-account/hooks/useCloudAccounts';
import { IdentityProfileDialog } from '@/modules/identity-profile/components/IdentityProfileDialog';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import type { CloudSwitchTarget } from '@/shared/platform/antigravityAppTarget';
import { ModelRoutingDialog } from './ModelRoutingDialog';
import { useToast } from '@/components/ui/use-toast';
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalizedErrorMessage } from '@/shared/utils/errorMessages';
import { readFinalizedOperationDiagnostic } from '@/shared/observability/operationDiagnostic';
import { useAppConfig } from '@/modules/config/hooks/useAppConfig';
import { isNumber } from 'lodash-es';
import {
  formatAiCreditsAmount,
  type AccountSortKey,
} from '@/modules/cloud-account/utils/quota-display';
import { ACCOUNT_TIER_UNKNOWN_KEY } from '@/modules/cloud-account/utils/account-tier-filter';
import { readCloudAccountSwitchErrorCode } from '@/modules/cloud-account/services/cloud-account-switch.schema';
import { startAntigravity } from '@/modules/antigravity-runtime/actions/process';
import {
  DEFAULT_CLOUD_ACCOUNT_LIST_FILTER,
  useCloudAccountListView,
} from '@/modules/cloud-account/hooks/useCloudAccountListView';
import type { GridLayout } from '@/modules/cloud-account/components/CloudAccountList.constants';
import { CloudAccountBatchActionBar } from '@/modules/cloud-account/components/CloudAccountBatchActionBar';
import { CloudAccountGrid } from '@/modules/cloud-account/components/CloudAccountGrid';
import {
  CloudAccountLoadError,
  CloudAccountLoadingState,
} from '@/modules/cloud-account/components/CloudAccountListFallbacks';
import { CloudAccountToolbar } from '@/modules/cloud-account/components/CloudAccountToolbar';
import { AccountHealthMenu, CloudAccountSearchFilters } from './CloudAccountSearchFilters';
import { CloudAccountSwitchHistory } from './CloudAccountSwitchHistory';
import { CloudAccountOrganization } from './CloudAccountOrganization';
import { DeleteCloudAccountDialog } from './DeleteCloudAccountDialog';
import type { OrganizedCloudAccountView } from '../cloud-account-organization.schema';
import { FeedbackState } from '@/components/ui/feedback-state';
import { Button } from '@/components/ui/button';
import type { QuotaWindow } from '@/modules/cloud-account/utils/quota-groups';
import {
  readQuotaGroupVisibility,
  saveQuotaGroupVisibility,
} from '@/modules/cloud-account/utils/quota-group-visibility';
import {
  readQuotaWindowPreference,
  saveQuotaWindowPreference,
} from '@/modules/cloud-account/utils/quota-window-preference';
import {
  readMinimalModePreference,
  saveMinimalModePreference,
} from '@/modules/cloud-account/utils/minimal-mode-preference';

export function CloudAccountList() {
  return (
    <AccountSelectionProvider>
      <CloudAccountListContent />
    </AccountSelectionProvider>
  );
}

function CloudAccountListContent() {
  const { t } = useTranslation();
  const { data: warmupConfig } = useWeeklyWarmupConfig();
  // Read local snapshots after background warmups; this does not request provider quota.
  const {
    data: accounts,
    isLoading,
    isError,
    error,
    errorUpdatedAt,
    refetch,
  } = useCloudAccounts(warmupConfig?.enabled ? 60_000 : false);
  const { config, saveConfig } = useAppConfig();
  const refreshMutation = useRefreshQuota(accounts);
  const deleteMutation = useDeleteCloudAccount();
  const switchMutation = useSwitchCloudAccount();

  const { data: autoSwitchEnabled, isLoading: isSettingsLoading } = useAutoSwitchEnabled();
  const setAutoSwitchMutation = useSetAutoSwitchEnabled();
  const forcePollMutation = useForcePollCloudMonitor();

  const { toast } = useToast();
  const lastLoadErrorToastAtRef = useRef<number>(0);

  const gridLayout: GridLayout = (config?.grid_layout as GridLayout) || 'auto';
  const [quotaWindow, setQuotaWindow] = useState<QuotaWindow>(() =>
    readQuotaWindowPreference(() => window.localStorage),
  );

  useEffect(() => {
    saveQuotaWindowPreference(() => window.localStorage, quotaWindow);
  }, [quotaWindow]);

  const [quotaGroupVisibility, setQuotaGroupVisibility] = useState(() =>
    readQuotaGroupVisibility(() => window.localStorage),
  );
  useEffect(() => {
    saveQuotaGroupVisibility(() => window.localStorage, quotaGroupVisibility);
  }, [quotaGroupVisibility]);

  const [isMinimalMode, setIsMinimalMode] = useState<boolean>(() =>
    readMinimalModePreference(() => window.localStorage),
  );
  useEffect(() => {
    saveMinimalModePreference(() => window.localStorage, isMinimalMode);
  }, [isMinimalMode]);

  async function updateGridLayout(layout: GridLayout) {
    if (config) {
      await saveConfig({ ...config, grid_layout: layout });
    }
  }

  const sortModel = config?.account_sort_model;
  const sortKey = config?.account_sort ?? 'recently-used';
  const currentSort = useMemo<AccountSortKey>(
    () => (sortModel ? { model: sortModel } : sortKey),
    [sortKey, sortModel],
  );
  const sortModels = useMemo(
    () =>
      Array.from(
        new Set(
          (accounts ?? []).flatMap((a) =>
            Object.keys(a.quota?.models ?? {}).filter(
              (id) => config?.model_visibility?.[id] !== false,
            ),
          ),
        ),
      ).sort(),
    [accounts, config?.model_visibility],
  );
  const [accountFilter, setAccountFilter] = useState(DEFAULT_CLOUD_ACCOUNT_LIST_FILTER);
  const hasSearchFilters =
    accountFilter.email.trim().length > 0 ||
    accountFilter.health !== 'all' ||
    Boolean(accountFilter.group || accountFilter.tag);

  const {
    sortedAccounts,
    healthCounts,
    recommendationsByAccount,
    tierOptions,
    effectiveSelectedTierKeys,
    effectiveSelectedTierKeySet,
    hasActiveTierFilter,
    visibleAccountIds,
  } = useCloudAccountListView(accounts, config, currentSort, accountFilter, quotaWindow);

  const { refreshSelectedAccounts, deleteSelectedAccounts, setSelectedProxyEnabled } =
    useCloudAccountBatchActions({
      visibleAccountIds,
      deleteMutation,
    });

  const getTierOptionLabel = useCallback(
    (key: string, label: string) => {
      if (key === ACCOUNT_TIER_UNKNOWN_KEY) {
        return t('cloud.tierFilter.unknown');
      }

      return label;
    },
    [t],
  );

  const tierFilterButtonLabel = useMemo(() => {
    if (!hasActiveTierFilter) {
      return t('cloud.tierFilter.all');
    }

    if (effectiveSelectedTierKeys.length === 1) {
      const selectedOption = tierOptions.find(
        (option) => option.key === effectiveSelectedTierKeys[0],
      );
      return selectedOption
        ? getTierOptionLabel(selectedOption.key, selectedOption.label)
        : t('cloud.tierFilter.all');
    }

    return t('cloud.tierFilter.selectedCount', { count: effectiveSelectedTierKeys.length });
  }, [effectiveSelectedTierKeys, getTierOptionLabel, hasActiveTierFilter, t, tierOptions]);

  const [identityAccount, setIdentityAccount] = useState<CloudAccountView | null>(null);
  const [deletingAccount, setDeletingAccount] = useState<OrganizedCloudAccountView | null>(null);
  const selectionStore = useAccountSelectionStore();

  useEffect(() => {
    if (!isError || !errorUpdatedAt || errorUpdatedAt === lastLoadErrorToastAtRef.current) {
      return;
    }

    toast({
      error,
      title: t('cloud.error.loadFailed'),
      description: getLocalizedErrorMessage(error, t),
      variant: 'destructive',
    });
    lastLoadErrorToastAtRef.current = errorUpdatedAt;
  }, [error, errorUpdatedAt, isError, t, toast]);

  function handleRefresh(id: string) {
    console.log(`[Renderer] Triggering refresh for: ${id}`);
    refreshMutation.mutate(
      { accountId: id },
      {
        onSuccess: (updatedAccount) => {
          const credits = updatedAccount.quota?.ai_credits?.credits;
          if (isNumber(credits)) {
            toast({
              title: t('cloud.toast.quotaRefreshed'),
              variant: 'success',
              description: t('cloud.toast.refreshCreditsAvailable', {
                amount: formatAiCreditsAmount(credits),
              }),
            });
            return;
          }

          toast({
            title: t('cloud.toast.quotaRefreshed'),
            variant: 'success',
            description: t('cloud.toast.refreshCreditsUnavailable'),
          });
        },
        onError: (err) =>
          toast({
            error: err,
            title: t('cloud.toast.refreshFailed'),
            description: getLocalizedErrorMessage(err, t),
            variant: 'destructive',
          }),
      },
    );
  }

  function handleSwitch(id: string, appTarget?: CloudSwitchTarget) {
    switchMutation.mutate(
      { accountId: id, appTarget },
      {
        onSuccess: async () => {
          if (appTarget === 'agy') {
            try {
              await startAntigravity('agy');
            } catch (error) {
              toast({
                error,
                title: t(
                  'cloud.toast.cliLaunchFailed',
                  'Account switched, but Antigravity CLI could not be started',
                ),
                description: getLocalizedErrorMessage(error, t),
                variant: 'destructive',
              });
              return;
            }
          }
          toast({
            title: t('cloud.toast.switched.title'),
            variant: 'success',
            description: t('cloud.toast.switched.description'),
          });
        },
        onError: (err) => {
          const switchCode = readCloudAccountSwitchErrorCode(err) ?? 'switch-failed';
          const hasSpecificGuidance =
            switchCode === 'acp-shared-login' || switchCode === 'account-verification-required';
          toast({
            error: err,
            title: t('cloud.toast.switchFailed'),
            description:
              !hasSpecificGuidance && readFinalizedOperationDiagnostic(err)
                ? getLocalizedErrorMessage(err, t)
                : t(`cloud.toast.switchFailureCodes.${switchCode}`),
            variant: 'destructive',
          });
        },
      },
    );
  }

  function handleDelete(id: string) {
    const target =
      sortedAccounts.find((item) => item.id === id) ??
      (accounts ?? []).find((item) => item.id === id) ??
      null;
    setDeletingAccount(target);
  }

  function handleConfirmDelete(id: string) {
    deleteMutation.mutate(
      { accountId: id },
      {
        onSuccess: () => {
          toast({ title: t('cloud.toast.deleted'), variant: 'success' });
          selectionStore.getState().setSelected(id, false);
          setDeletingAccount(null);
        },
        onError: (error) => {
          toast({ error, title: t('cloud.toast.deleteFailed'), variant: 'destructive' });
        },
      },
    );
  }

  function handleManageIdentity(id: string) {
    const target = (accounts || []).find((item) => item.id === id) || null;
    setIdentityAccount(target);
  }

  function handleToggleAutoSwitch(checked: boolean) {
    setAutoSwitchMutation.mutate(
      { enabled: checked },
      {
        onSuccess: () =>
          toast({
            title: checked ? t('cloud.toast.autoSwitchOn') : t('cloud.toast.autoSwitchOff'),
            variant: 'success',
          }),
        onError: (error) =>
          toast({ error, title: t('cloud.toast.updateSettingsFailed'), variant: 'destructive' }),
      },
    );
  }

  function handleForcePoll() {
    if (forcePollMutation.isPending) return;
    forcePollMutation.mutate(undefined, {
      onSuccess: () => toast({ title: t('cloud.polling') }),
      onError: (err) =>
        toast({
          error: err,
          title: t('cloud.toast.pollFailed'),
          description: getLocalizedErrorMessage(err, t),
          variant: 'destructive',
        }),
    });
  }

  async function toggleTierFilter(tierKey: string, checked: boolean) {
    if (!config) {
      return;
    }

    const nextSelectedKeys = new Set(effectiveSelectedTierKeys);
    if (checked) {
      nextSelectedKeys.add(tierKey);
    } else {
      nextSelectedKeys.delete(tierKey);
    }

    await saveConfig({
      ...config,
      account_tier_filter: Array.from(nextSelectedKeys),
    });
  }

  async function resetTierFilter() {
    if (!config) {
      return;
    }

    await saveConfig({
      ...config,
      account_tier_filter: [],
    });
  }

  async function handleSortChange(option: AccountSortKey) {
    if (config) {
      await saveConfig(
        typeof option === 'string'
          ? { ...config, account_sort: option, account_sort_model: null }
          : { ...config, account_sort_model: option.model },
      );
    }
  }

  if (isLoading) {
    return <CloudAccountLoadingState />;
  }

  if (isError) {
    return <CloudAccountLoadError error={error} onRetry={() => refetch()} />;
  }

  const refreshingAccountId = refreshMutation.isPending
    ? refreshMutation.variables?.accountId
    : undefined;
  const deletingAccountId = deleteMutation.isPending
    ? deleteMutation.variables?.accountId
    : undefined;
  const switchingAccountId = switchMutation.isPending
    ? switchMutation.variables?.accountId
    : undefined;
  const switchingTarget = switchMutation.isPending
    ? switchMutation.variables?.appTarget
    : undefined;

  const ide = accounts?.find((account) => account.is_active_ide);
  return (
    <div data-slot="cloud-account-list" className="@container/accounts flex flex-col gap-4 pb-20">
      <WeeklyBoostPanel
        accounts={accounts ?? []}
        value={config?.proxy?.weekly_boost}
        onChange={async (weekly_boost) => {
          if (!config?.proxy) {
            throw new Error('Settings unavailable');
          }
          await saveConfig({ ...config, proxy: { ...config.proxy, weekly_boost } });
        }}
        renderToolbar={(boost) => (
          <CloudAccountToolbar
            title={<h1 className="text-page-title text-foreground">{t('cloud.title')}</h1>}
            accountSummary={
              accounts && accounts.length > 0 ? (
                <p className="text-muted-foreground text-xs tabular-nums">
                  {t('cloud.search.total', { total: accounts.length })}
                  {ide && (
                    <span>
                      {' '}
                      · {t('cloud.search.ide')}{' '}
                      <strong
                        className="text-foreground inline-block max-w-36 truncate align-bottom"
                        title={ide.email}
                      >
                        {ide.name || ide.email}
                      </strong>
                    </span>
                  )}
                </p>
              ) : undefined
            }
            notices={
              <>
                {healthCounts.exception > 0 && accountFilter.health !== 'exception' && (
                  <div
                    role="status"
                    className="bg-destructive/5 border-destructive/25 text-destructive flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
                  >
                    <TriangleAlert className="size-4" />
                    {t('cloud.search.issues', { count: healthCounts.exception })}
                    <Button
                      variant="outline"
                      size="xs"
                      className="text-foreground ml-auto"
                      onClick={() => setAccountFilter({ ...accountFilter, health: 'exception' })}
                    >
                      {t('cloud.search.review')}
                    </Button>
                  </div>
                )}
                <div className="grid auto-cols-fr gap-2 empty:hidden @[760px]:grid-flow-col">
                  {warmupConfig && !isMinimalMode && (
                    <AccountWarmupBar warmupConfig={warmupConfig} accounts={accounts ?? []} />
                  )}
                  {boost}
                </div>
              </>
            }
            routingControl={
              config?.proxy && (
                <ModelRoutingDialog
                  accounts={accounts ?? []}
                  value={config.proxy.model_routing_rules}
                  onSave={async (model_routing_rules) => {
                    await saveConfig({
                      ...config,
                      proxy: { ...config.proxy, model_routing_rules },
                    });
                  }}
                />
              )
            }
            switchHistoryControl={<CloudAccountSwitchHistory accounts={accounts ?? []} />}
            searchFiltersControl={
              accounts && accounts.length > 0 ? (
                <CloudAccountSearchFilters
                  filter={accountFilter}
                  onChange={setAccountFilter}
                  counts={healthCounts}
                />
              ) : undefined
            }
            secondaryFiltersControl={
              accounts && accounts.length > 0 ? (
                <>
                  <CloudAccountOrganization
                    accounts={accounts}
                    visibleAccountIds={visibleAccountIds}
                    group={accountFilter.group ?? null}
                    tag={accountFilter.tag ?? null}
                    onFilterChange={(filter) =>
                      setAccountFilter((previous) => ({ ...previous, ...filter }))
                    }
                  />
                  <AccountHealthMenu filter={accountFilter} onChange={setAccountFilter} />
                </>
              ) : undefined
            }
            visibleCount={
              accounts && accounts.length > 0
                ? t('cloud.search.showing', {
                    visible: sortedAccounts.length,
                    total: accounts.length,
                  })
                : undefined
            }
            visibleAccountIds={visibleAccountIds}
            autoSwitchEnabled={autoSwitchEnabled}
            isSettingsLoading={isSettingsLoading}
            isSetAutoSwitchPending={setAutoSwitchMutation.isPending}
            isForcePollPending={forcePollMutation.isPending}
            tierOptions={tierOptions}
            effectiveSelectedTierKeySet={effectiveSelectedTierKeySet}
            hasActiveTierFilter={hasActiveTierFilter}
            tierFilterButtonLabel={tierFilterButtonLabel}
            currentSort={currentSort}
            sortModels={sortModels}
            gridLayout={gridLayout}
            quotaWindow={quotaWindow}
            quotaGroupVisibility={quotaGroupVisibility}
            isMinimalMode={isMinimalMode}
            getTierOptionLabel={getTierOptionLabel}
            onToggleAutoSwitch={handleToggleAutoSwitch}
            onForcePoll={handleForcePoll}
            onResetTierFilter={() => {
              resetTierFilter();
            }}
            onToggleTierFilter={(tierKey, checked) => {
              toggleTierFilter(tierKey, checked);
            }}
            onSortChange={(option) => {
              handleSortChange(option);
            }}
            onUpdateGridLayout={(layout) => {
              updateGridLayout(layout);
            }}
            onQuotaWindowChange={setQuotaWindow}
            onQuotaGroupVisibilityChange={setQuotaGroupVisibility}
            onToggleMinimalMode={setIsMinimalMode}
          />
        )}
      >
        <CloudAccountBatchActionBar
          visibleAccounts={sortedAccounts}
          onRefreshSelected={refreshSelectedAccounts}
          onDeleteSelected={deleteSelectedAccounts}
          onSetProxyEnabled={setSelectedProxyEnabled}
        />

        {hasSearchFilters && sortedAccounts.length === 0 && (accounts?.length ?? 0) > 0 ? (
          <FeedbackState
            kind="empty"
            title={t('cloud.list.noFilteredAccounts')}
            description={t(
              accountFilter.group || accountFilter.tag
                ? 'cloud.organization.no-matches'
                : 'cloud.search.no-matches',
            )}
            className="bg-card rounded-lg border"
          >
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAccountFilter(DEFAULT_CLOUD_ACCOUNT_LIST_FILTER)}
            >
              {t(
                accountFilter.group || accountFilter.tag
                  ? 'cloud.organization.clear-filters'
                  : 'cloud.search.clear',
              )}
            </Button>
          </FeedbackState>
        ) : (
          <CloudAccountGrid
            accounts={sortedAccounts}
            sourceAccountCount={accounts?.length ?? 0}
            gridLayout={gridLayout}
            quotaWindow={quotaWindow}
            quotaGroupVisibility={quotaGroupVisibility}
            isMinimalMode={isMinimalMode}
            recommendationsByAccount={recommendationsByAccount}
            hasActiveTierFilter={hasActiveTierFilter}
            refreshingAccountId={refreshingAccountId}
            deletingAccountId={deletingAccountId}
            switchingAccountId={switchingAccountId}
            switchingTarget={switchingTarget}
            onRefresh={handleRefresh}
            onDelete={handleDelete}
            onSwitch={handleSwitch}
            onManageIdentity={handleManageIdentity}
            onResetTierFilter={() => {
              resetTierFilter();
            }}
          />
        )}
      </WeeklyBoostPanel>
      <IdentityProfileDialog
        account={identityAccount}
        open={Boolean(identityAccount)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setIdentityAccount(null);
          }
        }}
      />

      <DeleteCloudAccountDialog
        account={deletingAccount}
        open={Boolean(deletingAccount)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleteMutation.isPending) {
            setDeletingAccount(null);
          }
        }}
        onConfirm={handleConfirmDelete}
        isDeleting={deleteMutation.isPending}
      />
    </div>
  );
}
