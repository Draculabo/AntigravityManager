import { useId, useState } from 'react';
import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ServiceConfigSnapshot } from '@/modules/config/service-config.schema';

type AccountStrategy = ServiceConfigSnapshot['proxy']['account_selection_strategy'];
interface ProxyAccountStrategyProps {
  value: AccountStrategy;
  onChange(value: AccountStrategy): Promise<void>;
  weeklyQuotaPriorityEnabled: boolean;
  onWeeklyQuotaPriorityChange(value: boolean): Promise<void>;
}

export function ProxyAccountStrategy({
  value,
  onChange,
  weeklyQuotaPriorityEnabled,
  onWeeklyQuotaPriorityChange,
}: ProxyAccountStrategyProps) {
  const { t } = useTranslation();
  const id = useId();
  const weeklyPriorityId = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async (next: string) => {
    if (next !== 'balanced' && next !== 'account-first') {
      return;
    }
    setSaving(true);
    setFailed(false);
    try {
      await onChange(next);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const saveWeeklyPriority = async (next: boolean) => {
    setSaving(true);
    setFailed(false);
    try {
      await onWeeklyQuotaPriorityChange(next);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="bg-card border-border divide-border divide-y rounded-lg border"
    >
      <div className="space-y-3 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0 space-y-0.5">
            <Label
              id={`${id}-heading`}
              htmlFor={id}
              className="text-foreground text-sm font-semibold"
            >
              {t('proxy.account-strategy.title')}
            </Label>
            <p className="text-muted-foreground text-xs">
              {t(
                value === 'account-first'
                  ? 'proxy.account-strategy.account-first-description'
                  : 'proxy.account-strategy.balanced-description',
              )}
            </p>
          </div>
          <Select
            value={value}
            disabled={saving}
            onValueChange={(next) => {
              save(next);
            }}
          >
            <SelectTrigger id={id} className="w-full shrink-0 sm:w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="balanced">{t('proxy.account-strategy.balanced')}</SelectItem>
              <SelectItem value="account-first">
                {t('proxy.account-strategy.account-first')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="border-info-border bg-info-soft text-info flex items-start gap-2 rounded-md border px-3 py-2 text-xs">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <p className="min-w-0">{t('proxy.account-strategy.client-description')}</p>
        </div>
      </div>

      <div className="space-y-2 px-4 py-3.5 sm:px-5">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor={weeklyPriorityId}>{t('proxy.account-strategy.weekly-priority')}</Label>
            <p className="text-muted-foreground text-xs" id={`${weeklyPriorityId}-description`}>
              {t('proxy.account-strategy.weekly-priority-description')}
            </p>
          </div>
          <Switch
            id={weeklyPriorityId}
            aria-describedby={`${weeklyPriorityId}-description`}
            checked={weeklyQuotaPriorityEnabled}
            disabled={saving}
            onCheckedChange={(next) => {
              saveWeeklyPriority(next);
            }}
          />
        </div>
        {failed && (
          <p role="alert" className="text-destructive text-xs">
            {t('proxy.account-strategy.save-failed')}
          </p>
        )}
      </div>
    </section>
  );
}
