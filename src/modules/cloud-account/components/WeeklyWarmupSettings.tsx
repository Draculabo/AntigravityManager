import { CalendarClock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import {
  useSetWeeklyWarmupConfig,
  useWeeklyWarmupConfig,
} from '@/modules/cloud-account/hooks/useCloudAccounts';
import {
  DEFAULT_WEEKLY_WARMUP_CONFIG,
  type WeeklyWarmupGroup,
} from '@/modules/cloud-account/services/weekly-warmup-contract';

const GROUPS: WeeklyWarmupGroup[] = ['claude', 'gemini'];

export function WeeklyWarmupSettings() {
  const { t } = useTranslation();
  const {
    data: config = DEFAULT_WEEKLY_WARMUP_CONFIG,
    isLoading,
    isError,
    refetch,
  } = useWeeklyWarmupConfig();
  const mutation = useSetWeeklyWarmupConfig();
  const disabled = isLoading || isError || mutation.isPending;

  const updateGroup = (group: WeeklyWarmupGroup, enabled: boolean) => {
    const groups = enabled
      ? Array.from(new Set([...config.groups, group]))
      : config.groups.filter((candidate) => candidate !== group);
    mutation.mutate({ ...config, groups });
  };

  return (
    <Card className="border-border rounded-lg shadow-none">
      <CardHeader className="px-4 py-4 sm:px-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <CardTitle className="flex items-center gap-2">
              <CalendarClock className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
              <span>{t('settings.weekly-warmup.title')}</span>
            </CardTitle>
            <CardDescription>{t('settings.weekly-warmup.description')}</CardDescription>
          </div>
          <Switch
            aria-label={t('settings.weekly-warmup.enabled')}
            checked={config.enabled}
            disabled={disabled}
            onCheckedChange={(enabled) => mutation.mutate({ ...config, enabled })}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
        <p className="text-muted-foreground text-xs">{t('settings.weekly-warmup.cost-notice')}</p>
        {(isError || mutation.isError) && (
          <p role="alert" className="text-destructive text-sm">
            {t('settings.weekly-warmup.error')}
          </p>
        )}
        {isError && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              refetch();
            }}
          >
            {t('settings.weekly-warmup.retry')}
          </Button>
        )}
        <p className="text-muted-foreground text-xs">{t('settings.weekly-warmup.groups')}</p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {GROUPS.map((group) => (
            <div
              key={group}
              className="border-border bg-background/50 flex items-center justify-between gap-3 rounded-md border px-3.5 py-2.5"
            >
              <Label htmlFor={`weekly-warmup-${group}`} className="min-w-0 wrap-anywhere">
                {t(`settings.weekly-warmup.group.${group}`)}
              </Label>
              <Switch
                id={`weekly-warmup-${group}`}
                checked={config.groups.includes(group)}
                disabled={disabled}
                onCheckedChange={(enabled) => updateGroup(group, enabled)}
              />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
