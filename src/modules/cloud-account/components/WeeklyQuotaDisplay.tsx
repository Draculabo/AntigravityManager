import { CalendarDays } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { CompactQuotaRow } from '@/modules/cloud-account/components/CompactQuotaRow';
import { QuotaBucketEvidence } from './QuotaBucketEvidence';
import { useQuotaResetClock } from '../hooks/use-quota-reset-clock';
import type { WeeklyQuotaItem } from '@/modules/cloud-account/utils/quota-groups';
import {
  QUOTA_BAR_COLOR_CLASS_BY_STATUS,
  QUOTA_TEXT_COLOR_CLASS_BY_STATUS,
} from '@/modules/cloud-account/components/quota-colors';
import {
  clampQuotaPercentage,
  formatResetTimeLabel,
  formatResetTimeTitle,
  formatTimeRemaining,
  getQuotaStatus,
} from '@/modules/cloud-account/utils/quota-display';

interface WeeklyQuotaDisplayProps {
  items: WeeklyQuotaItem[];
  hasQuotaSummary: boolean;
  variant?: 'card' | 'compact';
}

export function WeeklyQuotaDisplay({
  items,
  hasQuotaSummary,
  variant = 'card',
}: WeeklyQuotaDisplayProps) {
  const { t } = useTranslation();
  const now = useQuotaResetClock(
    items.map((item) => item.resetTime),
    items.map((item) => item.bucket.observed_at ?? '').join(':'),
  );

  if (items.length === 0) {
    return (
      <div
        className={`text-muted-foreground bg-muted/30 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md py-2 text-xs ${variant === 'card' ? 'px-3 leading-5' : 'px-2'}`}
      >
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 opacity-50" />
          <span>{t('cloud.quota-window.no-weekly-quota')}</span>
        </div>
        <span className="text-xs">
          {t(
            hasQuotaSummary
              ? 'cloud.quota-window.weekly-bucket-unavailable'
              : 'cloud.quota-window.weekly-summary-unavailable',
          )}
        </span>
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <CompactQuotaRow label={t('cloud.quota-window.compact-weekly-short')}>
        {items.map((item) => {
          const status = getQuotaStatus(item.percentage);
          const groupName = item.groupName || t('cloud.card.quotaGroupUnknown');
          const label = items.some((other) => other !== item && other.groupName === item.groupName)
            ? `${groupName} · ${item.bucketLabel}`
            : groupName;
          const resetRemaining = item.resetTime ? formatTimeRemaining(item.resetTime) : null;
          const resetLabel = resetRemaining
            ? `${t('cloud.card.resetPrefix')}: ${resetRemaining}`
            : null;

          return (
            <div key={item.id} className="flex min-w-0 flex-col gap-1">
              <div className="flex items-center justify-between gap-1.5 text-[10px] leading-tight">
                <div className="flex min-w-0 items-center gap-1.5 truncate">
                  <span
                    className="text-muted-foreground truncate"
                    title={[label, ...(item.supported ?? [])].join('\n')}
                  >
                    {label}
                  </span>
                  {resetLabel && (
                    <span
                      className="text-muted-foreground/70 shrink-0 text-[9px]"
                      title={formatResetTimeTitle(item.resetTime, t('cloud.card.resetTime'))}
                    >
                      {resetLabel}
                    </span>
                  )}
                </div>
                <span
                  className={`shrink-0 font-mono text-[10px] ${QUOTA_TEXT_COLOR_CLASS_BY_STATUS[status]}`}
                >
                  {item.percentage}%
                </span>
              </div>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div
                      tabIndex={0}
                      role="progressbar"
                      aria-label={`${groupName}: ${item.bucketLabel}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={clampQuotaPercentage(item.percentage)}
                      className="bg-muted h-1.5 w-full overflow-hidden rounded-full"
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${QUOTA_BAR_COLOR_CLASS_BY_STATUS[status]}`}
                        style={{ width: `${clampQuotaPercentage(item.percentage)}%` }}
                      />
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>
                    <QuotaBucketEvidence bucket={item.bucket} now={now} />
                    <p className="text-xs">
                      {groupName}: {item.percentage}%
                    </p>
                    <p className="text-muted-foreground text-[10px]">
                      {formatResetTimeLabel(item.resetTime, {
                        prefix: t('cloud.card.resetPrefix'),
                        unknown: t('cloud.card.resetUnknown'),
                      })}
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
          );
        })}
      </CompactQuotaRow>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 px-2 py-1">
        <CalendarDays className="text-muted-foreground h-3.5 w-3.5" />
        <span className="text-muted-foreground/70 text-[10px] font-bold tracking-wider uppercase">
          {t('cloud.quota-window.weekly')}
        </span>
        <div className="bg-border/50 h-px flex-1" />
      </div>
      {items.map((item) => {
        const status = getQuotaStatus(item.percentage);
        return (
          <div key={item.id} className="bg-muted/25 rounded-lg border px-2 py-2">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold" title={item.supported?.join('\n')}>
                  {item.groupName || t('cloud.card.quotaGroupUnknown')}
                </div>
                <div className="text-muted-foreground truncate text-[9px]">{item.bucketLabel}</div>
              </div>
              <span
                className={`font-mono text-xs font-bold ${QUOTA_TEXT_COLOR_CLASS_BY_STATUS[status]}`}
              >
                {item.percentage}%
              </span>
            </div>
            <div className="bg-muted h-1.5 overflow-hidden rounded-full">
              <div
                className={`h-full rounded-full transition-all duration-300 ${QUOTA_BAR_COLOR_CLASS_BY_STATUS[status]}`}
                style={{ width: `${clampQuotaPercentage(item.percentage)}%` }}
              />
            </div>
            <div
              className="text-muted-foreground mt-1 truncate text-[9px]"
              title={formatResetTimeTitle(item.resetTime, t('cloud.card.resetTime'))}
            >
              {formatResetTimeLabel(item.resetTime, {
                prefix: t('cloud.card.resetPrefix'),
                unknown: t('cloud.card.resetUnknown'),
              })}
            </div>
            <QuotaBucketEvidence bucket={item.bucket} now={now} />
          </div>
        );
      })}
    </div>
  );
}
