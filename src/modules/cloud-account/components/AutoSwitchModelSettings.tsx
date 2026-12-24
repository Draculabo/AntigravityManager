import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCloudAccounts,
  useAutoSwitchModelsConfig,
  useSetAutoSwitchModelsConfig,
} from '@/modules/cloud-account/hooks/useCloudAccounts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { Loader2, Search, RotateCcw, Save } from 'lucide-react';
import { SettingsDisclosureCard } from '@/modules/config/components/SettingsDisclosureCard';
import { filter, flatMap, includes, size, sortBy, uniq } from 'lodash-es';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';

function collectAvailableModelIds(accounts: CloudAccountView[] | undefined): string[] {
  if (!accounts) {
    return [];
  }

  const modelNames = flatMap(accounts, (account) => {
    if (!account.quota?.models) {
      return [];
    }

    return Object.keys(account.quota.models);
  });

  return sortBy(uniq(modelNames));
}

function filterModelIdsByQuery(modelIds: string[], query: string): string[] {
  const normalizedSearchQuery = query.toLowerCase();

  return filter(modelIds, (modelId) => includes(modelId.toLowerCase(), normalizedSearchQuery));
}

interface InnerProps {
  accounts: CloudAccountView[] | undefined;
  initialConfig: Record<string, { enabled: boolean; priority: boolean }>;
  collapsible?: boolean;
}

function AutoSwitchModelSettingsInner({
  accounts,
  initialConfig,
  collapsible = false,
}: InnerProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const setConfigMutation = useSetAutoSwitchModelsConfig();

  const [searchQuery, setSearchQuery] = useState('');
  const [modelConfigMap, setModelConfigMap] =
    useState<Record<string, { enabled: boolean; priority: boolean }>>(initialConfig);

  // Get all unique models from all accounts
  const availableModelIds = useMemo(() => {
    return collectAvailableModelIds(accounts);
  }, [accounts]);

  // Filter models based on search term
  const filteredModelIds = useMemo(() => {
    return filterModelIdsByQuery(availableModelIds, searchQuery);
  }, [availableModelIds, searchQuery]);

  const handleSearchQueryChange = (nextQuery: string) => {
    setSearchQuery(nextQuery);
  };

  const handleIncludeChange = (modelId: string, checked: boolean) => {
    setModelConfigMap((prev) => {
      const existing = prev[modelId] || { enabled: true, priority: false };
      return {
        ...prev,
        [modelId]: {
          ...existing,
          enabled: checked,
          // Disable priority if excluded
          priority: checked ? existing.priority : false,
        },
      };
    });
  };

  const handlePriorityChange = (modelId: string, checked: boolean) => {
    setModelConfigMap((prev) => {
      const existing = prev[modelId] || { enabled: true, priority: false };
      return {
        ...prev,
        [modelId]: {
          ...existing,
          priority: checked,
        },
      };
    });
  };

  const resetConfigOverrides = () => {
    setModelConfigMap({});
  };

  const saveConfigSettings = async () => {
    try {
      await setConfigMutation.mutateAsync(modelConfigMap);
      toast({
        title: t('settings.autoSwitchModels.saved'),
        variant: 'default',
      });
    } catch (error) {
      console.error('Failed to save auto-switch model config:', error);
      toast({ error, title: t('settings.autoSwitchModels.saveFailed'), variant: 'destructive' });
    }
  };

  const isModelEnabled = (modelId: string): boolean => {
    return modelConfigMap[modelId]?.enabled !== false;
  };

  const isModelPriority = (modelId: string): boolean => {
    return !!modelConfigMap[modelId]?.priority;
  };

  const isResetDisabled = useMemo(() => {
    return size(modelConfigMap) === 0;
  }, [modelConfigMap]);

  const priorityCount = useMemo(() => {
    return availableModelIds.filter(
      (modelId) => modelConfigMap[modelId]?.enabled !== false && modelConfigMap[modelId]?.priority,
    ).length;
  }, [availableModelIds, modelConfigMap]);

  const summary =
    priorityCount > 0
      ? `${t('settings.providerGroupings.models', { count: availableModelIds.length })} · ${t('settings.autoSwitchModels.priorityLabel')} ${priorityCount}`
      : t('settings.providerGroupings.models', { count: availableModelIds.length });

  const body = (
    <div className="space-y-4">
      <div className="relative">
        <Search
          className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2"
          aria-hidden="true"
        />
        <Input
          placeholder={t('settings.autoSwitchModels.searchPlaceholder')}
          value={searchQuery}
          onChange={(event) => handleSearchQueryChange(event.target.value)}
          className="pl-10"
        />
      </div>

      <div className="border-border max-h-96 space-y-1 overflow-y-auto rounded-lg border p-2">
        {filteredModelIds.length === 0 ? (
          <div className="text-muted-foreground py-8 text-center text-sm">
            {searchQuery
              ? t('settings.autoSwitchModels.noModelsFound')
              : t('settings.autoSwitchModels.noModels')}
          </div>
        ) : (
          filteredModelIds.map((modelId) => {
            const isEnabled = isModelEnabled(modelId);
            const isPriority = isModelPriority(modelId);
            return (
              <div
                key={modelId}
                className="hover:bg-muted/50 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md px-3 py-2"
              >
                <span className="min-w-0 flex-1 font-mono text-xs break-all sm:text-sm">
                  {modelId}
                </span>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`switch-enable-${modelId}`}
                      checked={isEnabled}
                      onCheckedChange={(checked) =>
                        handleIncludeChange(modelId, checked as boolean)
                      }
                    />
                    <label
                      htmlFor={`switch-enable-${modelId}`}
                      className="text-muted-foreground cursor-pointer text-xs font-medium"
                    >
                      {t('settings.autoSwitchModels.includeLabel')}
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`switch-priority-${modelId}`}
                      checked={isPriority}
                      disabled={!isEnabled}
                      onCheckedChange={(checked) =>
                        handlePriorityChange(modelId, checked as boolean)
                      }
                    />
                    <label
                      htmlFor={`switch-priority-${modelId}`}
                      className={`cursor-pointer text-xs font-medium ${
                        isEnabled ? 'text-muted-foreground' : 'text-muted-foreground/50'
                      }`}
                    >
                      {t('settings.autoSwitchModels.priorityLabel')}
                    </label>
                  </div>

                  {isEnabled && isPriority && (
                    <Badge variant="default" className="bg-primary text-primary-foreground text-xs">
                      {t('settings.autoSwitchModels.priorityLabel')}
                    </Badge>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="flex flex-wrap gap-2 pt-2">
        <Button
          variant="outline"
          size="sm"
          onClick={resetConfigOverrides}
          disabled={isResetDisabled}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          {t('settings.modelVisibility.reset')}
        </Button>
        <Button size="sm" onClick={saveConfigSettings} disabled={setConfigMutation.isPending}>
          {setConfigMutation.isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="size-4" aria-hidden="true" />
          )}
          {setConfigMutation.isPending
            ? t('settings.autoSwitchModels.saving')
            : t('settings.autoSwitchModels.save')}
        </Button>
      </div>
    </div>
  );

  if (collapsible) {
    return (
      <SettingsDisclosureCard
        title={t('settings.autoSwitchModels.title')}
        description={t('settings.autoSwitchModels.description')}
        summary={summary}
      >
        {body}
      </SettingsDisclosureCard>
    );
  }

  return (
    <Card className="border-border rounded-lg shadow-none">
      <CardHeader className="px-4 py-4 sm:px-5">
        <CardTitle className="flex flex-wrap items-center gap-2">
          <span>{t('settings.autoSwitchModels.title')}</span>
          <Badge variant="secondary">
            {t('settings.providerGroupings.models', { count: filteredModelIds.length })}
          </Badge>
        </CardTitle>
        <CardDescription>{t('settings.autoSwitchModels.description')}</CardDescription>
      </CardHeader>
      <CardContent className="px-4 pb-4 sm:px-5 sm:pb-5">{body}</CardContent>
    </Card>
  );
}

export function AutoSwitchModelSettings({ collapsible = false }: { collapsible?: boolean } = {}) {
  const { t } = useTranslation();
  const { data: accounts, isLoading: accountsLoading } = useCloudAccounts();
  const { data: currentConfig, isLoading: configLoading } = useAutoSwitchModelsConfig();

  if (accountsLoading || configLoading) {
    if (collapsible) {
      return (
        <SettingsDisclosureCard
          title={t('settings.autoSwitchModels.title')}
          description={t('settings.autoSwitchModels.description')}
          summary={t('common.loading')}
        >
          <div className="text-muted-foreground flex items-center gap-2 py-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            <span>{t('common.loading')}</span>
          </div>
        </SettingsDisclosureCard>
      );
    }
    return (
      <Card className="border-border rounded-lg shadow-none">
        <CardContent className="flex items-center justify-center p-6">
          <Loader2 className="h-6 w-6 animate-spin" />
          <span className="ml-2">{t('common.loading')}</span>
        </CardContent>
      </Card>
    );
  }

  const configKey = JSON.stringify(currentConfig || {});

  return (
    <AutoSwitchModelSettingsInner
      key={configKey}
      accounts={accounts}
      initialConfig={currentConfig || {}}
      collapsible={collapsible}
    />
  );
}
