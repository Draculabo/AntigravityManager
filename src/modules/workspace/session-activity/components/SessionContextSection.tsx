import { skipToken, useQuery } from '@tanstack/react-query';
import { Layers3 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ipc } from '@/ipc/manager';
import { cn } from '@/shared/ui/utils';
import { type SessionActivityDetail, sessionActivityRefreshIntervalMs } from '../contracts';

const contextColors = ['bg-chart-1', 'bg-chart-2', 'bg-chart-4', 'bg-chart-5', 'bg-chart-3'];

export function SessionContextSection({
  session,
  overview,
  contextAgents,
  number,
  percent,
}: Pick<SessionActivityDetail, 'session' | 'overview' | 'contextAgents'> & {
  number: Intl.NumberFormat;
  percent: Intl.NumberFormat;
}) {
  const { t } = useTranslation();
  const unavailable = t('session-activity.unavailable');
  const [contextAgentId, setContextAgentId] = useState('main');
  const selectedAgent = contextAgents.find(({ id }) => id === contextAgentId);
  const agentContext = useQuery({
    queryKey: ['workspace-session-activity', session.ref, 'agent-context', selectedAgent?.id],
    queryFn: selectedAgent
      ? () =>
          ipc.client.workspace.sessionActivity.agentContext({
            ref: session.ref,
            agentId: selectedAgent.id,
          })
      : skipToken,
    refetchInterval: sessionActivityRefreshIntervalMs,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: 'always',
    gcTime: 0,
  });
  const context = selectedAgent ? agentContext.data : session.context;
  const limit = context?.limit ?? 0;
  const occupancy = context && limit > 0 ? Math.min(context.used / limit, 1) : null;
  const labeledTokens = context?.breakdown.reduce((sum, entry) => sum + entry.tokens, 0) ?? 0;
  const contextInput = selectedAgent ? undefined : overview?.contextInput;
  const inputTotal = contextInput ? contextInput.cached + contextInput.newInput : 0;
  const estimated = !selectedAgent && overview?.compactedPending;
  return (
    <section aria-label={t('session-activity.context')} className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Layers3 aria-hidden="true" className="text-muted-foreground size-4 self-center" />
          {t('session-activity.context')}
        </h3>
        {!selectedAgent && !!overview?.compactions && (
          <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">
            {t('session-activity.compaction-count', {
              value: number.format(overview.compactions),
            })}
          </span>
        )}
        {contextAgents.length > 0 && (
          <Select value={selectedAgent?.id ?? 'main'} onValueChange={setContextAgentId}>
            <SelectTrigger
              aria-label={t('session-activity.context-source')}
              className="w-auto max-w-full min-w-32 gap-2"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="main">{t('session-activity.main-agent')}</SelectItem>
              {contextAgents.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        {context && limit > 0 && (
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-sm leading-tight font-semibold tabular-nums">
              {t(
                estimated
                  ? 'session-activity.context-estimated-occupancy'
                  : 'session-activity.context-occupancy',
                {
                  percent: percent.format(context.used / limit),
                },
              )}
            </span>
            <span className="border-border bg-muted/70 text-muted-foreground rounded-full border px-2 py-0.5 text-xs tabular-nums">
              {t('session-activity.context-remaining', {
                value: number.format(Math.max(0, limit - context.used)),
              })}{' '}
              ({percent.format(Math.max(0, limit - context.used) / limit)})
            </span>
          </div>
        )}
        <p className="text-muted-foreground text-xs tabular-nums">
          {context
            ? limit > 0
              ? t('session-activity.context-over-limit', {
                  used: number.format(context.used),
                  limit: number.format(limit),
                })
              : t('session-activity.context-used', { used: number.format(context.used) })
            : selectedAgent && agentContext.isPending
              ? t('session-activity.loading-details')
              : unavailable}
        </p>
      </div>
      {estimated && (
        <p className="text-muted-foreground mt-2 text-xs">
          {t('session-activity.context-compacted-estimate')}
          {overview.preCompactPercent != null && (
            <>
              {' '}
              ·{' '}
              {t('session-activity.context-before-compaction', {
                percent: percent.format(overview.preCompactPercent / 100),
              })}
            </>
          )}
        </p>
      )}
      {selectedAgent && agentContext.isError && (
        <div
          role="status"
          className="text-muted-foreground mt-2 flex flex-wrap items-center gap-2 text-xs"
        >
          {t('session-activity.agent-context-error')}
          <Button type="button" size="sm" variant="outline" onClick={() => agentContext.refetch()}>
            {t('action.retry')}
          </Button>
        </div>
      )}
      {context && occupancy !== null && (
        <div
          role="progressbar"
          aria-label={t('session-activity.context')}
          aria-valuemin={0}
          aria-valuenow={Math.min(context.used, limit)}
          aria-valuemax={limit}
          aria-valuetext={t('session-activity.context-percent', {
            percent: percent.format(context.used / limit),
          })}
          className="bg-muted mt-2.5 flex h-2.5 overflow-hidden rounded-full"
        >
          {context.breakdown.map(({ key, tokens }, index) => (
            <span
              key={key}
              className={cn('h-full shrink-0', contextColors[index % contextColors.length])}
              style={{
                width: `${(100 * occupancy * tokens) / (Math.max(context.used, labeledTokens) || 1)}%`,
              }}
            />
          ))}
          {context.used > labeledTokens && (
            <span
              className="bg-primary h-full shrink-0"
              style={{
                width: `${(100 * occupancy * (context.used - labeledTokens)) / context.used}%`,
              }}
            />
          )}
        </div>
      )}
      {!!context?.breakdown.length && (
        <dl className="mt-3 space-y-2 text-xs">
          {context.breakdown.map((entry, index) => (
            <div key={entry.key} className="flex min-w-0 items-baseline justify-between gap-2">
              <dt className="text-muted-foreground flex min-w-0 items-baseline gap-1.5 [overflow-wrap:anywhere]">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-2 shrink-0 rounded-sm',
                    contextColors[index % contextColors.length],
                  )}
                />
                {entry.kind === 'client'
                  ? entry.label || t('session-activity.context')
                  : t(`session-activity.context-${entry.kind}`)}
              </dt>
              <dd className="flex shrink-0 items-baseline gap-2 font-medium tabular-nums">
                <span>{number.format(entry.tokens)}</span>
                {limit > 0 && (
                  <span className="text-muted-foreground min-w-10 text-end">
                    {percent.format(entry.tokens / limit)}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {contextInput && inputTotal > 0 && (
        <dl className="border-border mt-3 space-y-2 border-t pt-3 text-xs tabular-nums">
          {(
            [
              ['cached-context', contextInput.cached],
              ['new-context-input', contextInput.newInput],
            ] as const
          ).map(([label, tokens]) => (
            <div key={label} className="flex items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">{t(`session-activity.${label}`)}</dt>
              <dd className="flex shrink-0 items-baseline gap-2 font-medium">
                <span>{number.format(tokens)}</span>
                <span className="text-muted-foreground min-w-10 text-end">
                  {percent.format(tokens / inputTotal)}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {!selectedAgent && !!overview?.modelContexts?.length && (
        <div className="border-border mt-3 space-y-2 border-t pt-3">
          <h4 className="text-muted-foreground text-xs font-medium">
            {t('session-activity.context-models')}
          </h4>
          <dl className="space-y-2 text-xs">
            {overview.modelContexts.map((model) => (
              <div
                key={model.key}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"
              >
                <dt className={cn('font-medium', model.isCurrent && 'text-primary')}>
                  {model.shortName}
                  {model.role && <> · {t(`session-activity.context-role-${model.role}`)}</>}
                </dt>
                <dd className="text-muted-foreground tabular-nums">
                  {number.format(model.usedTokens)}
                  {model.maxTokens
                    ? ` / ${number.format(model.maxTokens)} · ${percent.format(model.usedTokens / model.maxTokens)}`
                    : ''}
                  {model.compactions > 0 && (
                    <>
                      {' '}
                      ·{' '}
                      {t('session-activity.compaction-count', {
                        value: number.format(model.compactions),
                      })}
                    </>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
