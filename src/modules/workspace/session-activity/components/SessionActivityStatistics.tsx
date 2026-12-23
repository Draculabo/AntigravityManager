import { Activity, ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/shared/ui/utils';
import type { SessionActivityDetail } from '../contracts';

function duration(milliseconds: number | null | undefined, language: string | undefined) {
  if (milliseconds == null) {
    return '–';
  }
  const unit = milliseconds >= 60_000 ? 'minute' : 'second';
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit,
    maximumFractionDigits: 1,
  }).format(milliseconds / (unit === 'minute' ? 60_000 : 1000));
}

export function SessionActivityStatistics({
  detail,
  number,
  percent,
}: {
  detail: SessionActivityDetail;
  number: Intl.NumberFormat;
  percent: Intl.NumberFormat;
}) {
  const { t, i18n } = useTranslation();
  const stats = detail.overview?.statistics;
  const last = detail.turns.findLast(
    ({ tokensPerSecond, output, firstTokenMs }) =>
      tokensPerSecond !== null || output !== null || firstTokenMs !== null,
  );
  const latestTps = stats?.latestTps ?? last?.tokensPerSecond;
  const total = stats?.totalTokens;
  const cost = detail.overview?.costUsd;
  const subagents = detail.subagentTotals;
  const money = new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'currency',
    currency: 'USD',
  });
  const compact = new Intl.NumberFormat(i18n.resolvedLanguage, {
    notation: 'compact',
    maximumFractionDigits: 2,
  });
  const formatNumber = (value: number | null | undefined) =>
    value == null ? '–' : number.format(value);
  const formatSpeed = (value: number | null | undefined) =>
    value == null ? '–' : t('session-activity.speed-per-second', { value: number.format(value) });
  const counts = [
    [
      'turns-and-steps',
      stats ? `${number.format(stats.turnCount)} / ${number.format(stats.stepCount)}` : '–',
    ],
    ['total-tokens', total ? compact.format(total) : '–'],
    ['session-requests', formatNumber(stats?.requestCount)],
    ...(stats?.errorCount ? ([['session-errors', number.format(stats.errorCount)]] as const) : []),
    ...(cost == null ? [] : ([['reference-cost', money.format(cost)]] as const)),
    ['avg-speed', formatSpeed(stats?.tps)],
    ['peak-speed', formatSpeed(stats?.peakTps)],
    ['latest-speed', formatSpeed(latestTps)],
    [
      'cache-hit',
      stats?.cacheHitPercent == null ? '–' : percent.format(stats.cacheHitPercent / 100),
    ],
  ] as const;
  const durations = [
    ['model-time', duration(stats?.modelTimeMs, i18n.resolvedLanguage)],
    ['tool-time', duration(stats?.toolTimeMs, i18n.resolvedLanguage)],
    ['average-first-token', duration(stats?.avgTtftMs, i18n.resolvedLanguage)],
  ] as const;
  const more = [
    ['session-input-tokens', stats?.inputTokens],
    ['session-cache-read-tokens', stats?.cacheReadTokens],
    ['session-output-tokens', stats?.outputTokens],
    ['session-thinking-tokens', stats?.thinkingTokens],
    ['session-tool-calls', stats?.toolCount],
  ] as const;
  const childRows = subagents
    ? ([
        ['total-tokens', compact.format(subagents.totalTokens)],
        ...(total == null
          ? []
          : ([['combined-tokens', compact.format(total + subagents.totalTokens)]] as const)),
        [
          'requests-and-tools',
          `${number.format(subagents.requestCount)} / ${number.format(subagents.toolCount)}`,
        ],
        ...(subagents.cacheHitPercent == null
          ? []
          : ([['cache-hit', percent.format(subagents.cacheHitPercent / 100)]] as const)),
        ...(subagents.costUsd == null
          ? []
          : ([['reference-cost', money.format(subagents.costUsd)]] as const)),
        ...(subagents.costUsd == null || cost == null
          ? []
          : ([['combined-cost', money.format(cost + subagents.costUsd)]] as const)),
      ] as const)
    : [];
  return (
    <section
      aria-label={t('session-activity.session-statistics')}
      className="bg-card min-w-0 rounded-xl border"
    >
      <div className="px-4 pt-4 pb-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Activity aria-hidden="true" className="text-muted-foreground size-4" />
          {t('session-activity.session-statistics')}
        </h3>
        {detail.incomplete ? (
          <p role="status" className="text-muted-foreground mt-2 text-xs">
            {t('session-activity.timeline-incomplete')}
          </p>
        ) : (
          stats?.requestCount === 0 &&
          !total &&
          detail.turns.length > 0 &&
          detail.turns.every((turn) => !turn.response && !turn.tools?.length) && (
            <p role="status" className="text-muted-foreground mt-2 text-xs">
              {t('session-activity.no-recorded-reply')}
            </p>
          )
        )}
      </div>
      {[counts, durations].map((rows, index) => (
        <div key={index} className={cn('px-4 py-3 text-xs', index > 0 && 'border-border border-t')}>
          <dl className="space-y-2">
            {rows.map(([label, value]) => (
              <div
                key={label}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
              >
                <dt className="text-muted-foreground">{t(`session-activity.${label}`)}</dt>
                <dd
                  className={cn(
                    'shrink-0 font-medium tabular-nums',
                    label === 'session-errors' && 'text-destructive',
                  )}
                  title={label === 'total-tokens' ? formatNumber(total) : undefined}
                >
                  {value}
                </dd>
                {label === 'total-tokens' && stats?.usageSource && (
                  <dd className="text-muted-foreground basis-full text-xs">
                    {t(`session-activity.usage-${stats.usageSource}`)}
                  </dd>
                )}
              </div>
            ))}
          </dl>
          {index === 0 && stats && (
            <details className="group mt-3">
              <summary className="focus-visible:ring-ring flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm font-medium focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
                {t('session-activity.more-statistics')}
                <ChevronDown
                  aria-hidden="true"
                  className="size-3.5 -rotate-90 group-open:rotate-0"
                />
              </summary>
              <dl className="mt-3 space-y-2">
                {more.map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">{t(`session-activity.${label}`)}</dt>
                    <dd className="shrink-0 font-medium tabular-nums">{formatNumber(value)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </div>
      ))}
      {subagents && (
        <div className="border-border space-y-2 border-t px-4 py-3 text-xs">
          <h4 className="font-semibold">
            {t('session-activity.subagent-summary', { count: subagents.count })}
          </h4>
          <dl className="space-y-2">
            {childRows.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">{t(`session-activity.${label}`)}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
