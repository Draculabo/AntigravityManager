import { Bot } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/shared/ui/utils';
import type { SessionActivityDetail } from '../contracts';

export function SubagentSummary({
  subagents,
  metrics,
  number,
  percent,
}: {
  subagents: SessionActivityDetail['subagents'];
  metrics: SessionActivityDetail['subagentMetrics'];
  number: Intl.NumberFormat;
  percent: Intl.NumberFormat;
}) {
  const { t, i18n } = useTranslation();
  const standaloneSubagents = subagents?.filter(
    (agent) => !agent.id || !metrics?.some(({ id }) => id === agent.id),
  );
  const unavailable = t('session-activity.unavailable');
  const money = new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'currency',
    currency: 'USD',
  });
  return (
    <section aria-label={t('session-activity.subagents')} className="p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Bot aria-hidden="true" className="text-muted-foreground size-4" />
        {t('session-activity.subagents')}
      </h3>
      {!!metrics?.length && (
        <ul className="divide-border mt-2 divide-y">
          {metrics.map((agent) => {
            const used = agent.context?.used;
            const limit = agent.context?.limit;
            const usage = used != null && limit ? used / limit : null;
            return (
              <li key={agent.id} className="space-y-1.5 py-2 text-xs">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  {agent.status && (
                    <span
                      role="img"
                      aria-label={t(`session-activity.subagent-${agent.status}`)}
                      className={cn(
                        'size-1.5 self-center rounded-full',
                        agent.status === 'running' ? 'bg-success' : 'bg-muted-foreground',
                      )}
                    />
                  )}
                  <span className="font-medium">{agent.name}</span>
                  <span className="text-muted-foreground">{agent.model}</span>
                  {usage != null && (
                    <span className="ml-auto tabular-nums">{percent.format(usage)}</span>
                  )}
                </div>
                {used != null && (
                  <div className="text-muted-foreground flex flex-wrap items-center gap-2 tabular-nums">
                    {usage != null && (
                      <progress
                        aria-label={agent.name}
                        className="h-1.5 min-w-12 flex-1 accent-current"
                        value={Math.min(1, usage)}
                        max={1}
                      />
                    )}
                    {number.format(used)}
                    {limit ? ` / ${number.format(limit)}` : ''}
                    {!!agent.compactions && (
                      <span>
                        {t('session-activity.compaction-count', {
                          value: number.format(agent.compactions),
                        })}
                      </span>
                    )}
                  </div>
                )}
                <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                  {agent.statistics && (
                    <span>
                      {t('session-activity.total-tokens')}{' '}
                      {number.format(agent.statistics.totalTokens)}
                    </span>
                  )}
                  {agent.statistics?.cacheHitPercent != null && (
                    <span>
                      {t('session-activity.cache-hit')}{' '}
                      {percent.format(agent.statistics.cacheHitPercent / 100)}
                    </span>
                  )}
                  {agent.statistics?.tps != null && (
                    <span>
                      {t('session-activity.speed-per-second', {
                        value: number.format(agent.statistics.tps),
                      })}
                    </span>
                  )}
                  {agent.costUsd != null && <span>{money.format(agent.costUsd)}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {standaloneSubagents?.length ? (
        <ul className="divide-border mt-2 divide-y border-y">
          {standaloneSubagents.map((agent, index) => (
            <li
              key={`${agent.name}:${index}`}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm"
            >
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <span className="font-medium [overflow-wrap:anywhere]">{agent.name}</span>
                {agent.role && (
                  <span className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                    {agent.role}
                  </span>
                )}
              </div>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 text-xs font-medium',
                  agent.status === 'running' ? 'text-success' : 'text-muted-foreground',
                )}
              >
                <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
                {t(`session-activity.subagent-${agent.status}`)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        !metrics?.length && (
          <p className="text-muted-foreground mt-2 text-sm">
            {subagents === null ? unavailable : t('session-activity.no-subagents')}
          </p>
        )
      )}
    </section>
  );
}
