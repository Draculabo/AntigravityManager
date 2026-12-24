import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { UsageOverviewMetrics } from '../../audit/usage-overview.schema';

function metricValueSizeClass(value: string) {
  if (value.length >= 16) {
    return 'text-sm @[200px]:text-base @[240px]:text-lg';
  }
  if (value.length >= 14) {
    return 'text-base @[220px]:text-lg @[260px]:text-xl';
  }
  if (value.length >= 12) {
    return 'text-lg @[220px]:text-xl @[260px]:text-2xl';
  }
  return 'text-xl @[220px]:text-2xl';
}

export function TrafficUsageMetrics({
  totals,
  context,
  drill,
}: {
  totals: UsageOverviewMetrics;
  context: boolean;
  drill: (outcome: 'retried' | 'failed') => void;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const compact = new Intl.NumberFormat(i18n.language, {
    notation: 'compact',
    maximumFractionDigits: 1,
  });
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const cost = new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 8,
  });
  const pricedAttempts = totals.pricedAttempts ?? 0;
  const estimatedCost = pricedAttempts > 0 ? totals.estimatedCostUsd : undefined;
  const short = (value: number) => (value >= 10_000 ? compact : number).format(value);
  const rate = totals.cacheInputTokens
    ? percent.format(totals.cacheReadTokens / totals.cacheInputTokens)
    : '—';
  const values = {
    tokens:
      context && totals.peakInputTokens === null
        ? null
        : context
          ? totals.inputTokens
          : totals.inputTokens + totals.outputTokens,
    cache: totals.cacheMeasuredAttempts ? totals.cacheReadTokens : null,
    reasoning: totals.reasoningMeasuredAttempts ? totals.reasoningTokens : null,
  };
  const metrics = [
    {
      label: t(context ? 'traffic.input-tokens' : 'traffic.usage-observed-tokens'),
      value: values.tokens === null ? '—' : short(values.tokens),
      title: values.tokens === null ? undefined : number.format(values.tokens),
      detail: context
        ? undefined
        : t('traffic.usage-token-split', {
            input: short(totals.inputTokens),
            output: short(totals.outputTokens),
          }),
    },
    {
      label: t('traffic.usage-cache-reads'),
      value: values.cache === null ? '—' : short(values.cache),
      title: values.cache === null ? undefined : number.format(values.cache),
      detail: `${t('traffic.usage-cache-rate')} ${rate}`,
    },
    {
      label: t('traffic.usage-reasoning'),
      value: values.reasoning === null ? '—' : short(values.reasoning),
      title: values.reasoning === null ? undefined : number.format(values.reasoning),
      detail: values.reasoning === null ? undefined : t('traffic.usage-reasoning-source'),
    },
    context
      ? {
          label: t('traffic.usage-cache-rate'),
          value: rate,
          detail: t('traffic.usage-cache-coverage', { count: totals.cacheMeasuredAttempts }),
        }
      : {
          label: t('traffic.usage-requests'),
          value: short(totals.requests),
          title: number.format(totals.requests),
          detail: (
            <>
              <span>{t('traffic.usage-attempt-count', { value: short(totals.attempts) })}</span>
              {totals.incompleteRequests > 0 && (
                <span className="text-warning">
                  {t('traffic.usage-incomplete', { count: totals.incompleteRequests })}
                </span>
              )}
              {totals.retriedRequests > 0 && (
                <button
                  type="button"
                  className="text-primary cursor-pointer font-medium hover:underline"
                  onClick={() => drill('retried')}
                >
                  {t('traffic.usage-retry-count', { value: short(totals.retriedRequests) })}
                </button>
              )}
              {totals.failedRequests > 0 && (
                <button
                  type="button"
                  className="text-destructive cursor-pointer font-medium hover:underline"
                  onClick={() => drill('failed')}
                >
                  {t('traffic.usage-failed-count', { value: short(totals.failedRequests) })}
                </button>
              )}
            </>
          ),
        },
    ...(!context
      ? [
          {
            label: t('traffic.usage-api-cost'),
            value: estimatedCost === undefined ? '—' : cost.format(estimatedCost),
            title: t('traffic.usage-estimate-help'),
            detail:
              estimatedCost === undefined
                ? t('traffic.usage-estimate-unavailable')
                : t('traffic.usage-estimate-coverage', {
                    priced: number.format(pricedAttempts),
                    attempts: number.format(totals.attempts),
                  }),
          },
        ]
      : []),
  ] satisfies { label: string; value: string; title?: string; detail?: ReactNode }[];

  return (
    <div className="@container min-w-0">
      <dl
        className={`grid grid-cols-1 gap-2.5 @[420px]:grid-cols-2 ${
          context ? '@[760px]:grid-cols-4' : '@[600px]:grid-cols-3 @[980px]:grid-cols-5'
        }`}
      >
        {metrics.map(({ label, value, title, detail }, index) => (
          <div
            key={label}
            className={`bg-card border-border @container flex min-w-0 flex-col gap-0.5 rounded-lg border px-3.5 py-2.5 ${
              !context && index === 4 ? '@[420px]:col-span-2 @[980px]:col-span-1' : ''
            }`}
          >
            <dt className="text-muted-foreground text-[11px] leading-4 font-medium tracking-[0.01em] break-words">
              {label}
            </dt>
            <dd
              className={`text-foreground mt-0.5 leading-tight font-semibold tracking-tight whitespace-nowrap tabular-nums ${metricValueSizeClass(value)}`}
              title={title}
            >
              {value}
            </dd>
            {detail && (
              <dd className="text-muted-foreground/85 mt-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1.5 text-[11px] leading-4 break-words tabular-nums">
                {detail}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}
