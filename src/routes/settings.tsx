import { useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, FolderOpen, RefreshCw } from 'lucide-react';
import { useTheme } from '@/components/shared/theme-provider';
import { Button } from '@/components/ui/button';
import { FeedbackState } from '@/components/ui/feedback-state';
import { CommitOnBlurNumberInput } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/use-toast';
import { DiagnosisButton, CopyDiagnosisPrompt } from '@/modules/app-shell/DiagnosisButton';
import { checkForUpdates, getAppVersion, getPlatform } from '@/modules/app-shell/actions/app';
import { DesktopAppearanceSettings } from '@/modules/app-shell/components/DesktopAppearanceSettings';
import { SettingsSaveFeedback } from '@/modules/config/components/SettingsSaveFeedback';
import { WslAccountSync } from '@/modules/config/components/WslAccountSync';
import { ModelVisibilitySettings } from '@/modules/config/components/ModelVisibilitySettings';
import { useAppConfig } from '@/modules/config/hooks/useAppConfig';
import { AutoSwitchAccountScopeSettings } from '@/modules/cloud-account/components/AutoSwitchAccountScopeSettings';
import { AutoSwitchModelSettings } from '@/modules/cloud-account/components/AutoSwitchModelSettings';
import { WeeklyWarmupSettings } from '@/modules/cloud-account/components/WeeklyWarmupSettings';
import { openLogDirectory } from '@/modules/antigravity-runtime/actions/system';
import { AntigravityClientCacheSettings } from '@/modules/antigravity-runtime/components/AntigravityClientCacheSettings';
import {
  AgyCliPatchDangerCard,
  ClientLaunchOptionsDisclosure,
  useAntigravityClientLaunchSettings,
} from '@/modules/antigravity-runtime/components/AntigravityClientLaunchSettings';
import { ClaudeCoworkRuntimeSettings } from '@/modules/antigravity-runtime/components/ClaudeCoworkRuntimeSettings';
import { ErrorDiagnosticsCard } from '@/modules/error-diagnostics/ui';
import { isClarityAvailable } from '@/shared/analytics/clarity';

const tabTriggerClass =
  'text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground h-auto rounded-none border-b-2 border-transparent bg-transparent px-3 py-2 data-[state=active]:bg-transparent data-[state=active]:shadow-none';

function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const { t } = useTranslation();
  const settings = useAppConfig();
  const {
    config,
    isLoading,
    saveConfig,
    serviceAvailable,
    accountAlertPolicyAvailable,
    retryService,
  } = settings;
  const { toast } = useToast();
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const clientLaunchSettings = useAntigravityClientLaunchSettings({ config, saveConfig });
  const clarityAvailable = isClarityAvailable();

  const proxyConfig = config?.proxy;

  const { data: appVersion } = useQuery({
    queryKey: ['app', 'version'],
    queryFn: getAppVersion,
  });

  const { data: platform } = useQuery({
    queryKey: ['app', 'platform'],
    queryFn: getPlatform,
  });

  const isAutoStartSupported =
    platform === 'win32' || platform === 'darwin' || platform === 'linux';
  const isMac = platform === 'darwin';
  const supportsManualUpdateCheck =
    platform === 'win32' || platform === 'darwin' || platform === 'linux';

  const handleCheckForUpdates = async () => {
    setIsCheckingUpdates(true);
    try {
      const result = await checkForUpdates();
      if (result.status === 'up-to-date') {
        toast({
          title: t('update.upToDate'),
        });
      } else if (result.status === 'unsupported') {
        toast({
          title: t('update.unsupported'),
        });
      } else if (result.status === 'error') {
        toast({
          title: t('update.checkFailed'),
          description: result.message,
          variant: 'destructive',
        });
      }
    } catch (error) {
      toast({
        error,
        title: t('update.checkFailed'),
        description: error instanceof Error ? error.message : t('common.unknown'),
        variant: 'destructive',
      });
    } finally {
      setIsCheckingUpdates(false);
    }
  };

  if (isLoading || !config || !proxyConfig) {
    return (
      <FeedbackState
        kind="loading"
        title={t('common.loading')}
        description={t('common.reading-settings')}
        className="h-full"
      />
    );
  }

  return (
    <div className="page-shell space-y-3.5">
      <SettingsSaveFeedback {...settings} />

      <header className="border-border border-b pb-3">
        <h1 className="text-page-title text-balance">{t('settings.title')}</h1>
        <p className="text-muted-foreground mt-1 text-sm">{t('settings.description')}</p>
      </header>

      {(!serviceAvailable || !accountAlertPolicyAvailable) && (
        <div
          role="alert"
          className="border-destructive/30 bg-destructive/10 text-foreground flex flex-col gap-3 rounded-lg border p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              {t(
                'settings.service-unavailable',
                'Settings are unavailable right now. Please try again.',
              )}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => {
              retryService();
            }}
          >
            {t('settings.service-retry', 'Retry')}
          </Button>
        </div>
      )}

      <Tabs defaultValue="general" className="@container w-full space-y-3.5">
        <TabsList
          aria-label={t('settings.title')}
          className="border-border h-auto w-full max-w-full justify-start gap-1 overflow-x-auto overflow-y-hidden rounded-none border-b bg-transparent p-0"
        >
          <TabsTrigger value="general" className={tabTriggerClass}>
            {t('settings.general')}
          </TabsTrigger>
          <TabsTrigger value="models" className={tabTriggerClass}>
            {t('settings.accounts', t('settings.models'))}
          </TabsTrigger>
          <TabsTrigger value="operations" className={tabTriggerClass}>
            {t('settings.advanced', t('diagnosis.title'))}
          </TabsTrigger>
          <TabsTrigger value="about" className={tabTriggerClass}>
            {t('settings.about.title')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="mt-0 grid items-start gap-4 @[72rem]:grid-cols-2">
          <div className="min-w-0 space-y-4">
            <section
              aria-labelledby="settings-appearance-heading"
              className="bg-card border-border divide-border divide-y rounded-lg border"
            >
              <div className="px-4 py-3.5 sm:px-5">
                <h2
                  id="settings-appearance-heading"
                  className="text-foreground text-sm font-semibold"
                >
                  {t('settings.appearance.title')}
                </h2>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {t('settings.appearance.description')}
                </p>
              </div>
              <div className="divide-border divide-y px-4 sm:px-5">
                <div className="flex items-center justify-between gap-4 py-3.5">
                  <div className="min-w-0 space-y-0.5">
                    <Label htmlFor="dark-mode">{t('settings.darkMode')}</Label>
                    <p className="text-muted-foreground text-xs">
                      {t('settings.darkModeDescription')}
                    </p>
                  </div>
                  <Switch
                    id="dark-mode"
                    checked={theme === 'dark'}
                    onCheckedChange={(checked) => setTheme(checked ? 'dark' : 'light')}
                  />
                </div>
                <DesktopAppearanceSettings />
              </div>
            </section>

            <section
              aria-labelledby="settings-account-startup-heading"
              className="bg-card border-border divide-border divide-y rounded-lg border"
            >
              <div className="px-4 py-3.5 sm:px-5">
                <h2
                  id="settings-account-startup-heading"
                  className="text-foreground text-sm font-semibold"
                >
                  {t('settings.account.title')}
                </h2>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {t('settings.account.description')}
                </p>
              </div>
              <div className="divide-border divide-y px-4 sm:px-5">
                <div className="flex items-center justify-between gap-4 py-3.5">
                  <div className="min-w-0 space-y-0.5">
                    <Label htmlFor="settings-auto-refresh">
                      {t('settings.account.auto_refresh')}
                    </Label>
                    <p className="text-muted-foreground text-xs">
                      {t('settings.account.auto_refresh_desc')}
                    </p>
                  </div>
                  <Switch
                    id="settings-auto-refresh"
                    checked={config.auto_refresh || false}
                    onCheckedChange={async (checked) => {
                      await saveConfig({ ...config, auto_refresh: checked });
                    }}
                  />
                </div>

                <div className="flex items-center justify-between gap-4 py-3.5">
                  <div className="min-w-0 space-y-0.5">
                    <Label htmlFor="settings-auto-sync">{t('settings.account.auto_sync')}</Label>
                    <p className="text-muted-foreground text-xs">
                      {t('settings.account.auto_sync_desc')}
                    </p>
                  </div>
                  <Switch
                    id="settings-auto-sync"
                    checked={config.auto_sync || false}
                    onCheckedChange={async (checked) => {
                      await saveConfig({ ...config, auto_sync: checked });
                    }}
                  />
                </div>

                {isAutoStartSupported && (
                  <>
                    <div className="flex items-center justify-between gap-4 py-3.5">
                      <div className="min-w-0 space-y-0.5">
                        <Label htmlFor="settings-auto-startup">
                          {t('settings.startup.auto_startup')}
                        </Label>
                        <p className="text-muted-foreground text-xs">
                          {t('settings.startup.auto_startup_desc')}
                        </p>
                      </div>
                      <Switch
                        id="settings-auto-startup"
                        checked={config.auto_startup || false}
                        onCheckedChange={async (checked) => {
                          await saveConfig({ ...config, auto_startup: checked });
                        }}
                      />
                    </div>
                    <div className="space-y-2 py-3.5">
                      <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0 space-y-0.5">
                          <Label htmlFor="settings-start-in-tray">
                            {t('settings.startup.start_in_tray')}
                          </Label>
                          <p className="text-muted-foreground text-xs">
                            {t('settings.startup.start_in_tray_desc')}
                          </p>
                        </div>
                        <Switch
                          id="settings-start-in-tray"
                          checked={config.start_in_tray || false}
                          disabled={!config.auto_startup}
                          onCheckedChange={async (checked) => {
                            await saveConfig({ ...config, start_in_tray: checked });
                          }}
                        />
                      </div>
                      {isMac && (
                        <p className="text-muted-foreground text-xs">
                          {t('settings.startup.macos_hint')}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            </section>
          </div>
          <div className="min-w-0 space-y-4">
            <fieldset disabled={!accountAlertPolicyAvailable} className="min-w-0">
              <section
                aria-labelledby="settings-notifications-heading"
                className="bg-card border-border divide-border divide-y rounded-lg border"
              >
                <div className="px-4 py-3.5 sm:px-5">
                  <h2
                    id="settings-notifications-heading"
                    className="text-foreground text-sm font-semibold"
                  >
                    {t('settings.notifications.title')}
                  </h2>
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    {t('settings.notifications.description')}
                  </p>
                </div>
                <div className="divide-border divide-y px-4 sm:px-5">
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="min-w-0 space-y-0.5">
                      <Label htmlFor="settings-quota-alert">
                        {t('settings.notifications.quotaAlert')}
                      </Label>
                      <p className="text-muted-foreground text-xs">
                        {t('settings.notifications.quotaAlertDesc')}
                      </p>
                    </div>
                    <Switch
                      id="settings-quota-alert"
                      checked={config.quota_alert_enabled || false}
                      onCheckedChange={async (checked) => {
                        try {
                          await saveConfig({ ...config, quota_alert_enabled: checked });
                        } catch (error) {
                          toast({
                            error,
                            title: t('common.error'),
                            description: t('settings.notifications.saveFailed'),
                            variant: 'destructive',
                          });
                        }
                      }}
                    />
                  </div>
                  <div className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div className="min-w-0 space-y-0.5">
                      <Label htmlFor="settings-quota-threshold">
                        {t('settings.notifications.quotaThreshold')}
                      </Label>
                      <p className="text-muted-foreground text-xs">
                        {t('settings.notifications.quotaThresholdDesc')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <CommitOnBlurNumberInput
                        id="settings-quota-threshold"
                        min={0}
                        max={100}
                        value={config.quota_alert_threshold ?? 20}
                        onCommit={async (rawValue) => {
                          const parsed = parseInt(rawValue, 10);
                          if (isNaN(parsed) || parsed < 0 || parsed > 100) {
                            return;
                          }
                          try {
                            await saveConfig({ ...config, quota_alert_threshold: parsed });
                          } catch (error) {
                            toast({
                              error,
                              title: t('common.error'),
                              description: t('settings.notifications.thresholdSaveFailed'),
                              variant: 'destructive',
                            });
                          }
                        }}
                        className="w-20 text-center tabular-nums"
                      />
                      <span className="text-muted-foreground text-sm">%</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="min-w-0 space-y-0.5">
                      <Label htmlFor="settings-ai-credits-alert">
                        {t('settings.notifications.aiCreditsAlert')}
                      </Label>
                      <p className="text-muted-foreground text-xs">
                        {t('settings.notifications.aiCreditsAlertDesc')}
                      </p>
                    </div>
                    <Switch
                      id="settings-ai-credits-alert"
                      checked={config.ai_credits_alert_enabled || false}
                      onCheckedChange={async (checked) => {
                        try {
                          await saveConfig({ ...config, ai_credits_alert_enabled: checked });
                        } catch (error) {
                          toast({
                            error,
                            title: t('common.error'),
                            description: t('settings.notifications.saveFailed'),
                            variant: 'destructive',
                          });
                        }
                      }}
                    />
                  </div>
                  <div className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div className="min-w-0 space-y-0.5">
                      <Label htmlFor="settings-ai-credits-threshold">
                        {t('settings.notifications.aiCreditsThreshold')}
                      </Label>
                      <p className="text-muted-foreground text-xs">
                        {t('settings.notifications.aiCreditsThresholdDesc')}
                      </p>
                    </div>
                    <CommitOnBlurNumberInput
                      id="settings-ai-credits-threshold"
                      min={0}
                      value={config.ai_credits_alert_threshold ?? 5000}
                      onCommit={async (rawValue) => {
                        const parsed = parseInt(rawValue, 10);
                        if (isNaN(parsed) || parsed < 0) {
                          return;
                        }
                        try {
                          await saveConfig({ ...config, ai_credits_alert_threshold: parsed });
                        } catch (error) {
                          toast({
                            error,
                            title: t('common.error'),
                            description: t('settings.notifications.aiCreditsThresholdSaveFailed'),
                            variant: 'destructive',
                          });
                        }
                      }}
                      className="w-24 shrink-0 text-center tabular-nums"
                    />
                  </div>
                </div>
              </section>
            </fieldset>

            <section className="bg-card border-border flex flex-col gap-3 rounded-lg border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="min-w-0 space-y-0.5">
                <h2 className="text-foreground text-sm font-semibold">{t('settings.proxy_tab')}</h2>
                <p className="text-muted-foreground text-xs">{t('proxy.description')}</p>
              </div>
              <Button asChild variant="outline" size="sm" className="w-fit shrink-0">
                <Link to="/proxy" search={{ view: 'settings' }}>
                  {t('proxy.workspace.settings')}
                </Link>
              </Button>
            </section>

            <ClientLaunchOptionsDisclosure
              state={clientLaunchSettings.launchOptions}
              disabled={!serviceAvailable}
            />
          </div>
        </TabsContent>

        <TabsContent value="models" className="mt-0 space-y-4">
          <AutoSwitchAccountScopeSettings />
          <WeeklyWarmupSettings />
          <AutoSwitchModelSettings collapsible />
          <ModelVisibilitySettings collapsible />
          {platform === 'win32' && <WslAccountSync collapsible />}
        </TabsContent>

        <TabsContent value="operations" className="mt-0 space-y-4">
          <section className="bg-card border-border divide-border divide-y rounded-lg border">
            <AntigravityClientCacheSettings embedded />
            <div className="flex flex-col gap-3 px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-0.5">
                <h3 className="text-foreground text-sm font-semibold">{t('diagnosis.title')}</h3>
                <p className="text-muted-foreground text-xs">{t('diagnosis.describe')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <CopyDiagnosisPrompt />
                <DiagnosisButton source="settings" />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    openLogDirectory();
                  }}
                >
                  <FolderOpen className="size-4" aria-hidden="true" />
                  {t('action.openLogs')}
                </Button>
              </div>
            </div>
          </section>

          <ErrorDiagnosticsCard config={config} available={serviceAvailable} collapsible />
          <ClaudeCoworkRuntimeSettings collapsible />
          <AgyCliPatchDangerCard
            state={clientLaunchSettings.agyCliPatch}
            disabled={!serviceAvailable}
          />
        </TabsContent>

        <TabsContent value="about" className="mt-0 space-y-4">
          <section
            aria-labelledby="settings-about-heading"
            className="bg-card border-border divide-border divide-y rounded-lg border"
          >
            <div className="px-4 py-3.5 sm:px-5">
              <h2 id="settings-about-heading" className="text-foreground text-sm font-semibold">
                {t('settings.about.title')}
              </h2>
              <p className="text-muted-foreground mt-0.5 text-xs">
                {t('settings.about.description')}
              </p>
            </div>
            <dl className="divide-border divide-y px-4 text-sm sm:px-5">
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center sm:gap-4">
                <dt className="text-muted-foreground">{t('settings.version')}</dt>
                <dd className="font-mono font-medium tabular-nums">
                  {appVersion || t('common.unknown')}
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center sm:gap-4">
                <dt className="text-muted-foreground">{t('settings.platform')}</dt>
                <dd className="font-medium capitalize">{platform || t('common.unknown')}</dd>
              </div>
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center sm:gap-4">
                <dt className="text-muted-foreground">{t('settings.license')}</dt>
                <dd className="font-medium">CC BY-NC-SA 4.0</dd>
              </div>
              {supportsManualUpdateCheck && (
                <div className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center sm:gap-4">
                  <dt className="text-muted-foreground">{t('update.title')}</dt>
                  <dd>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-fit"
                      disabled={isCheckingUpdates}
                      onClick={() => {
                        handleCheckForUpdates();
                      }}
                    >
                      <RefreshCw
                        className={`size-4 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      {isCheckingUpdates ? t('update.checking') : t('update.checkNow')}
                    </Button>
                  </dd>
                </div>
              )}
            </dl>
          </section>

          <section
            aria-labelledby="settings-privacy-heading"
            className="bg-card border-border divide-border divide-y rounded-lg border"
          >
            <div className="px-4 py-3.5 sm:px-5">
              <h2 id="settings-privacy-heading" className="text-foreground text-sm font-semibold">
                {t('settings.privacy.title')}
              </h2>
              <p className="text-muted-foreground mt-0.5 text-xs">
                {t('settings.privacy.description')}
              </p>
            </div>
            <div className="divide-border divide-y px-4 sm:px-5">
              <div className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0 space-y-0.5">
                  <Label htmlFor="settings-error-reporting">
                    {t('settings.privacy.error_reporting')}
                  </Label>
                  <p className="text-muted-foreground text-xs">
                    {t('settings.privacy.error_reporting_desc')}
                  </p>
                </div>
                <Switch
                  id="settings-error-reporting"
                  checked={config.error_reporting_enabled || false}
                  onCheckedChange={async (checked) => {
                    await saveConfig({ ...config, error_reporting_enabled: checked });
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0 space-y-0.5">
                  <Label htmlFor="settings-telemetry">{t('settings.privacy.telemetry')}</Label>
                  <p className="text-muted-foreground text-xs">
                    {t('settings.privacy.telemetry_desc')}
                  </p>
                </div>
                <Switch
                  id="settings-telemetry"
                  checked={config.telemetry_enabled ?? true}
                  onCheckedChange={async (checked) => {
                    await saveConfig({ ...config, telemetry_enabled: checked });
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0 space-y-0.5">
                  <Label htmlFor="settings-clarity">{t('settings.privacy.clarity')}</Label>
                  <p className="text-muted-foreground text-xs">
                    {clarityAvailable
                      ? t('settings.privacy.clarity_desc')
                      : t('settings.privacy.clarity_unavailable')}
                  </p>
                </div>
                <Switch
                  id="settings-clarity"
                  checked={config.clarity_enabled ?? true}
                  disabled={!clarityAvailable}
                  onCheckedChange={async (checked) => {
                    await saveConfig({ ...config, clarity_enabled: checked });
                  }}
                />
              </div>
              <p className="text-muted-foreground py-3 text-xs">
                {t('settings.privacy.restart_note')}
              </p>
            </div>
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export const Route = createFileRoute('/settings')({
  component: SettingsPage,
});
