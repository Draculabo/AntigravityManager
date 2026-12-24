import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppConfig } from '@/modules/config/hooks/useAppConfig';
import { useCloudAccounts } from '@/modules/cloud-account/hooks/useCloudAccounts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Loader2, Search, RotateCcw, Save } from 'lucide-react';
import { filter, flatMap, includes, size, sortBy, sumBy, uniq, values } from 'lodash-es';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import { SettingsDisclosureCard } from './SettingsDisclosureCard';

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

export function ModelVisibilitySettings({ collapsible = false }: { collapsible?: boolean } = {}) {
  const { t } = useTranslation();
  const { config, saveConfig } = useAppConfig();
  const { data: accounts, isLoading: accountsLoading } = useCloudAccounts();

  const [searchQuery, setSearchQuery] = useState('');
  const [visibilityOverride, setVisibilityOverride] = useState<Record<string, boolean> | null>(
    null,
  );
  const [groupingOverride, setGroupingOverride] = useState<boolean | null>(null);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  const modelVisibilityMap = useMemo(
    () => visibilityOverride ?? config?.model_visibility ?? {},
    [visibilityOverride, config?.model_visibility],
  );
  const providerGroupingEnabled = groupingOverride ?? config?.provider_groupings_enabled ?? false;

  // Get all unique models from all accounts
  const availableModelIds = useMemo(() => {
    return collectAvailableModelIds(accounts);
  }, [accounts]);

  // Filter models based on search term
  const filteredModelIds = useMemo(() => {
    return filterModelIdsByQuery(availableModelIds, searchQuery);
  }, [availableModelIds, searchQuery]);

  const hiddenModelCount = useMemo(() => {
    return sumBy(values(modelVisibilityMap), (isVisible) => (isVisible === false ? 1 : 0));
  }, [modelVisibilityMap]);

  const isModelVisible = (modelId: string): boolean => {
    return modelVisibilityMap[modelId] !== false;
  };

  // Reset to defaults (all models visible)
  const resetVisibilityOverrides = () => {
    setVisibilityOverride({});
  };

  // Save configuration
  const saveVisibilitySettings = async () => {
    if (!config) {
      return;
    }

    setIsSavingSettings(true);
    try {
      const nextConfig = {
        ...config,
        model_visibility: modelVisibilityMap,
        provider_groupings_enabled: providerGroupingEnabled,
      };
      await saveConfig(nextConfig);
      setVisibilityOverride(null);
      setGroupingOverride(null);
    } catch (error) {
      console.error('Failed to save model visibility settings:', error);
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleSearchQueryChange = (nextQuery: string) => {
    setSearchQuery(nextQuery);
  };

  const handleProviderGroupingToggle = (checked: boolean) => {
    setGroupingOverride(checked);
  };

  const handleModelVisibilityChange = (modelId: string, checked: boolean) => {
    setVisibilityOverride((prev) => ({
      ...(prev ?? config?.model_visibility ?? {}),
      [modelId]: checked,
    }));
  };

  if (accountsLoading) {
    if (collapsible) {
      return (
        <SettingsDisclosureCard
          title={t('settings.modelVisibility.title')}
          description={t('settings.modelVisibility.description')}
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

  const summary = t('settings.modelVisibility.modelsShown', {
    visible: availableModelIds.length - hiddenModelCount,
    total: availableModelIds.length,
  });

  const body = (
    <div className="space-y-4">
      <div className="relative">
        <Search
          className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2"
          aria-hidden="true"
        />
        <Input
          placeholder={t('settings.modelVisibility.searchPlaceholder')}
          value={searchQuery}
          onChange={(event) => handleSearchQueryChange(event.target.value)}
          className="pl-10"
        />
      </div>

      <div className="border-border flex items-center justify-between gap-4 rounded-lg border p-3">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor="provider-groupings" className="text-sm font-medium">
            {t('settings.providerGroupings.enabled')}
          </Label>
          <p className="text-muted-foreground text-xs">
            {t('settings.providerGroupings.description')}
          </p>
        </div>
        <Switch
          id="provider-groupings"
          checked={providerGroupingEnabled}
          onCheckedChange={handleProviderGroupingToggle}
        />
      </div>

      <div className="border-border max-h-96 space-y-1 overflow-y-auto rounded-lg border p-2">
        {filteredModelIds.length === 0 ? (
          <div className="text-muted-foreground py-8 text-center text-sm">
            {searchQuery
              ? t('settings.modelVisibility.noModelsFound')
              : t('settings.modelVisibility.noModels')}
          </div>
        ) : (
          filteredModelIds.map((modelId) => {
            const isVisible = isModelVisible(modelId);
            return (
              <div
                key={modelId}
                className="hover:bg-muted/50 flex items-center gap-3 rounded-md px-3 py-2"
              >
                <Checkbox
                  id={`model-${modelId}`}
                  checked={isVisible}
                  onCheckedChange={(checked) =>
                    handleModelVisibilityChange(modelId, checked as boolean)
                  }
                />
                <label
                  htmlFor={`model-${modelId}`}
                  className="min-w-0 flex-1 cursor-pointer font-mono text-xs font-medium break-all sm:text-sm"
                >
                  {modelId}
                </label>
                {!isVisible && (
                  <Badge variant="secondary" className="shrink-0 text-xs">
                    {t('settings.modelVisibility.hidden')}
                  </Badge>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="flex flex-wrap gap-2 pt-2">
        <Button
          variant="outline"
          size="sm"
          onClick={resetVisibilityOverrides}
          disabled={size(modelVisibilityMap) === 0}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          {t('settings.modelVisibility.reset')}
        </Button>
        <Button size="sm" onClick={saveVisibilitySettings} disabled={isSavingSettings}>
          {isSavingSettings ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="size-4" aria-hidden="true" />
          )}
          {isSavingSettings
            ? t('settings.modelVisibility.saving')
            : t('settings.modelVisibility.save')}
        </Button>
      </div>

      <div className="border-border text-muted-foreground border-t pt-3 text-xs tabular-nums">
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
          <span>
            {t('settings.modelVisibility.totalModels')}: {availableModelIds.length}
          </span>
          <span>
            {t('settings.modelVisibility.visibleModels')}:{' '}
            {availableModelIds.length - hiddenModelCount}
          </span>
          <span>
            {t('settings.modelVisibility.hiddenModels')}: {hiddenModelCount}
          </span>
        </div>
      </div>
    </div>
  );

  if (collapsible) {
    return (
      <SettingsDisclosureCard
        title={t('settings.modelVisibility.title')}
        description={t('settings.modelVisibility.description')}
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
          <span>{t('settings.modelVisibility.title')}</span>
          <Badge variant="secondary">
            {t('settings.providerGroupings.models', { count: filteredModelIds.length })}
          </Badge>
        </CardTitle>
        <CardDescription>{t('settings.modelVisibility.description')}</CardDescription>
      </CardHeader>
      <CardContent className="px-4 pb-4 sm:px-5 sm:pb-5">{body}</CardContent>
    </Card>
  );
}
