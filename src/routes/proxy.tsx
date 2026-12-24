import { useMemo, useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { ipc } from '@/ipc/manager';
import { Button } from '@/components/ui/button';
import { FeedbackState } from '@/components/ui/feedback-state';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useCloudAccounts } from '@/modules/cloud-account/hooks/useCloudAccounts';
import { SettingsDisclosureCard } from '@/modules/config/components/SettingsDisclosureCard';
import { SettingsSaveFeedback } from '@/modules/config/components/SettingsSaveFeedback';
import { UpstreamProxySettings } from '@/modules/config/components/UpstreamProxySettings';
import { useAppConfig } from '@/modules/config/hooks/useAppConfig';
import { publishServiceConfig } from '@/modules/config/service-config-client';
import type { ServiceConfigSnapshot } from '@/modules/config/service-config.schema';
import { AuditAndThoughtStoreCard } from '@/modules/proxy-gateway/components/AuditAndThoughtStoreCard';
import { GatewayAccessSettings } from '@/modules/proxy-gateway/components/GatewayAccessSettings';
import { GatewayApiKeySettings } from '@/modules/proxy-gateway/components/GatewayApiKeySettings';
import { GatewayModelSettings } from '@/modules/proxy-gateway/components/GatewayModelSettings';
import { GatewayTools } from '@/modules/proxy-gateway/components/GatewayTools';
import { GatewayUserTokens } from '@/modules/proxy-gateway/components/GatewayUserTokens';
import { ProxyAccountStrategy } from '@/modules/proxy-gateway/components/ProxyAccountStrategy';
import { ProxyServiceControl } from '@/modules/proxy-gateway/components/ProxyServiceControl';
import {
  buildProxyModelOptions,
  quickClientModels,
} from '@/modules/proxy-gateway/components/proxy-example-models';
import { ImageSendWindowSettings } from '@/modules/proxy-gateway/ui';

type ProxyConfig = ServiceConfigSnapshot['proxy'];

function navLinkClass(active: boolean) {
  return `focus-visible:ring-ring inline-flex min-h-9 shrink-0 items-center border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors duration-150 select-none focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none ${
    active
      ? 'border-primary text-foreground'
      : 'border-transparent text-muted-foreground hover:text-foreground'
  }`;
}

function ProxyPage() {
  const view = Route.useSearch().view;
  const showSettings = view === 'settings';
  const showTokens = view === 'tokens';
  const showConnections = view === undefined;
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const settings = useAppConfig();
  const { config, isLoading, saveConfig, serviceAvailable, serviceLoading, retryService } =
    settings;
  const { data: cloudAccounts = [] } = useCloudAccounts();

  const [proxyConfig, setProxyConfig] = useState<ProxyConfig | undefined>(undefined);
  const sourceProxyConfig = serviceAvailable ? config?.proxy : undefined;
  const [previousProxyConfig, setPreviousProxyConfig] = useState<ProxyConfig | undefined>(
    undefined,
  );
  const [gatewayError, setGatewayError] = useState<string | null>(null);
  const runtimeStatus = useQuery({
    queryKey: ['gatewayStatus'],
    queryFn: () => ipc.client.gateway.status(),
    enabled: serviceAvailable,
    retry: false,
  });
  if (previousProxyConfig !== sourceProxyConfig) {
    setPreviousProxyConfig(sourceProxyConfig);
    if (sourceProxyConfig) {
      setProxyConfig(sourceProxyConfig);
    }
  }

  const updateProxyConfig = async (newProxyConfig: ProxyConfig) => {
    setProxyConfig(newProxyConfig);
    if (config) {
      await saveConfig({ ...config, proxy: newProxyConfig });
    }
  };

  const exampleModels = useMemo(
    () => buildProxyModelOptions(cloudAccounts, sourceProxyConfig),
    [cloudAccounts, sourceProxyConfig],
  );
  const quickModels = useMemo(
    () => quickClientModels(cloudAccounts, exampleModels, sourceProxyConfig),
    [cloudAccounts, exampleModels, sourceProxyConfig],
  );
  const activePort = runtimeStatus.data?.running ? runtimeStatus.data.port : undefined;
  const baseUrl = `http://localhost:${activePort || proxyConfig?.port || 8045}`;

  if (isLoading || serviceLoading) {
    return (
      <FeedbackState
        kind="loading"
        title={t('common.loading')}
        description={t('common.reading-settings')}
        className="h-full"
      />
    );
  }
  if (!serviceAvailable || !proxyConfig) {
    return (
      <FeedbackState
        kind="error"
        title={t('proxy.title')}
        description={t(
          'settings.service-unavailable',
          'Settings are unavailable right now. Please try again.',
        )}
        className="h-full"
      >
        <Button
          onClick={() => {
            retryService();
          }}
        >
          {t('settings.service-retry', 'Retry')}
        </Button>
      </FeedbackState>
    );
  }

  const statusLabel = runtimeStatus.isError
    ? t('proxy.service.status-unavailable')
    : !runtimeStatus.data
      ? t('agent-tools.loading')
      : runtimeStatus.data.running
        ? t('proxy.service.running')
        : t('proxy.service.stopped');

  const upstreamActiveCount = [
    proxyConfig.upstream_proxy.enabled,
    proxyConfig.experimental.context_cache_enabled,
    proxyConfig.image_scheduler.send_window_enabled,
  ].filter(Boolean).length;
  const upstreamSummary = `${upstreamActiveCount}/3`;

  const auditGiB = (proxyConfig.traffic_audit.max_disk_mib / 1024).toFixed(
    proxyConfig.traffic_audit.max_disk_mib % 1024 === 0 ? 0 : 1,
  );
  const recordsSummary = `${auditGiB} GiB · ${proxyConfig.thought_store.retention_days}d`;

  return (
    <div className="page-shell space-y-3.5">
      <SettingsSaveFeedback {...settings} />

      <header className="border-border flex flex-wrap items-start justify-between gap-3 border-b pb-3">
        <div className="min-w-0">
          <h1 className="text-page-title text-balance">
            {t(
              showTokens
                ? 'proxy.user-tokens.title'
                : showSettings
                  ? 'proxy.workspace.settings'
                  : 'nav.proxy',
            )}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">{t('proxy.description')}</p>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs tabular-nums ${
            runtimeStatus.data?.running
              ? 'border-success-border bg-success-soft text-success'
              : 'border-border bg-card text-muted-foreground'
          }`}
        >
          <span
            aria-hidden="true"
            className={`size-1.5 shrink-0 rounded-full ${
              runtimeStatus.data?.running ? 'bg-success' : 'bg-muted-foreground'
            }`}
          />
          <span>{baseUrl}</span>
        </span>
      </header>

      <nav
        aria-label={t('proxy.workspace.title')}
        className="border-border flex items-center gap-1 overflow-x-auto overflow-y-hidden border-b"
      >
        <Link
          to="/proxy"
          search={{}}
          aria-current={showConnections ? 'page' : undefined}
          className={navLinkClass(showConnections)}
        >
          {t('proxy.user-tokens.connections')}
        </Link>
        <Link
          to="/proxy"
          search={{ view: 'tokens' }}
          aria-current={showTokens ? 'page' : undefined}
          className={navLinkClass(showTokens)}
        >
          {t('proxy.user-tokens.title')}
        </Link>
        <Link
          to="/proxy"
          search={{ view: 'settings' }}
          aria-current={showSettings ? 'page' : undefined}
          className={navLinkClass(showSettings)}
        >
          {t('proxy.workspace.settings')}
        </Link>
      </nav>

      <div hidden={!showConnections} className="space-y-3.5">
        <section
          aria-labelledby="proxy-service-heading"
          className="bg-card border-border rounded-lg border"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className={`size-2 shrink-0 rounded-full ${
                  runtimeStatus.data?.running ? 'bg-success' : 'bg-muted-foreground'
                }`}
              />
              <div className="min-w-0">
                <h2 id="proxy-service-heading" className="text-foreground text-sm font-semibold">
                  {t('proxy.service.title')}
                </h2>
                <p className="text-muted-foreground text-xs">{t('proxy.service.description')}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                  runtimeStatus.data?.running
                    ? 'border-success-border bg-success-soft text-success'
                    : 'border-border bg-background text-muted-foreground'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`size-1.5 rounded-full ${
                    runtimeStatus.data?.running ? 'bg-success' : 'bg-muted-foreground'
                  }`}
                />
                {statusLabel}
              </span>
              {runtimeStatus.data && !runtimeStatus.isError ? (
                <ProxyServiceControl
                  config={proxyConfig}
                  running={runtimeStatus.data.running}
                  onRuntimeChange={() => runtimeStatus.refetch()}
                  onError={setGatewayError}
                />
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    runtimeStatus.refetch();
                  }}
                >
                  {t('agent-tools.retry')}
                </Button>
              )}
            </div>
          </div>
          {gatewayError && (
            <div
              role="alert"
              className="border-destructive/30 bg-destructive/10 text-destructive border-t px-4 py-3 text-sm sm:px-5"
            >
              {gatewayError}
            </div>
          )}
        </section>

        {showConnections && (
          <GatewayTools
            baseUrl={baseUrl}
            quickModels={quickModels}
            hasGatewayKey={proxyConfig.api_key_configured}
            trafficRecordingEnabled={proxyConfig.traffic_audit.enabled}
          />
        )}
      </div>

      {showTokens && (
        <GatewayUserTokens
          baseUrl={baseUrl}
          hasGatewayKey={proxyConfig.api_key_configured}
          modelOptions={exampleModels}
        />
      )}

      <div hidden={!showSettings} className="space-y-3.5">
        {showSettings && (
          <GatewayApiKeySettings
            configured={proxyConfig.api_key_configured}
            onKeyChanged={async (result) => {
              settings.recordServiceApplication(result);
              setProxyConfig(result.snapshot.proxy);
              await retryService();
            }}
          />
        )}

        <ProxyAccountStrategy
          value={proxyConfig.account_selection_strategy}
          weeklyQuotaPriorityEnabled={proxyConfig.weekly_quota_priority_enabled}
          onChange={async (account_selection_strategy) => {
            const previous = proxyConfig;
            try {
              await updateProxyConfig({ ...proxyConfig, account_selection_strategy });
            } catch (error) {
              setProxyConfig(previous);
              throw error;
            }
          }}
          onWeeklyQuotaPriorityChange={async (weekly_quota_priority_enabled) => {
            const previous = proxyConfig;
            try {
              await updateProxyConfig({ ...proxyConfig, weekly_quota_priority_enabled });
            } catch (error) {
              setProxyConfig(previous);
              throw error;
            }
          }}
        />

        <GatewayAccessSettings
          proxyConfig={proxyConfig}
          portEditable={runtimeStatus.data?.running === false}
          updateProxyConfig={updateProxyConfig}
        />

        <GatewayModelSettings
          proxyConfig={proxyConfig}
          updateProxyConfig={updateProxyConfig}
          setProxyConfig={setProxyConfig}
          onApplicationResult={settings.recordServiceApplication}
          onSaved={async () => {
            await retryService();
          }}
        />

        <SettingsDisclosureCard title={t('proxy.workspace.upstream')} summary={upstreamSummary}>
          <div className="space-y-3.5">
            <UpstreamProxySettings
              onApplicationResult={settings.recordServiceApplication}
              proxy={proxyConfig}
              available={serviceAvailable}
              onSaved={async () => {
                await retryService();
              }}
            />
            <div className="border-border flex items-center justify-between gap-4 rounded-lg border px-4 py-3.5 sm:px-5">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="settings-context-cache-enabled">
                  {t('proxy.config.context-cache-enabled')}
                </Label>
                <p className="text-muted-foreground text-xs">
                  {t('proxy.config.context-cache-enabled-desc')}
                </p>
              </div>
              <Switch
                id="settings-context-cache-enabled"
                checked={proxyConfig.experimental.context_cache_enabled}
                onCheckedChange={(checked) =>
                  updateProxyConfig({
                    ...proxyConfig,
                    experimental: {
                      ...proxyConfig.experimental,
                      context_cache_enabled: checked,
                    },
                  })
                }
              />
            </div>
            <ImageSendWindowSettings
              config={proxyConfig.image_scheduler}
              available={serviceAvailable}
            />
          </div>
        </SettingsDisclosureCard>

        <SettingsDisclosureCard title={t('proxy.workspace.records')} summary={recordsSummary}>
          <AuditAndThoughtStoreCard
            config={proxyConfig}
            revisionAvailable={Boolean(config?.auditRevision)}
            onReload={async () => {
              const [service] = await retryService();
              if (service.isError) {
                throw service.error;
              }
            }}
            onChange={async (patch) => {
              const result = await ipc.client.config.service.update({
                ...(patch.traffic_audit ? { expectedAuditRevision: config?.auditRevision } : {}),
                proxy: patch,
              });
              settings.recordServiceApplication(result);
              await publishServiceConfig(queryClient, result.snapshot);
              setProxyConfig(result.snapshot.proxy);
              return result.state;
            }}
          />
        </SettingsDisclosureCard>
      </div>
    </div>
  );
}

export const Route = createFileRoute('/proxy')({
  validateSearch: z.object({ view: z.enum(['settings', 'tokens']).optional().catch(undefined) }),
  component: ProxyPage,
});
