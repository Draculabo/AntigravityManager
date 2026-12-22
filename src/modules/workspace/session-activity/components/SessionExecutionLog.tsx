import { ORPCError } from '@orpc/client';
import { useInfiniteQuery } from '@tanstack/react-query';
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
import {
  matchesSessionActivityStep,
  type SessionActivityDetail,
  type TimelineCursor,
  sessionActivityRefreshIntervalMs,
  SessionActivityStepFilterSchema,
  SessionActivityTimelineSchema,
} from '../contracts';
import { SessionRequestTable } from './SessionRequestTable';
import { ToolCallDisclosure } from './ToolCallDisclosure';

function timelineEndpointMissing(error: unknown): boolean {
  return error instanceof ORPCError && error.code === 'NOT_FOUND';
}

export function SessionExecutionLog({
  detail,
  number,
  dateTime,
  milliseconds,
}: {
  detail: SessionActivityDetail;
  number: Intl.NumberFormat;
  dateTime: Intl.DateTimeFormat;
  milliseconds: Intl.NumberFormat;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState('all');
  const [view, setView] = useState<'timeline' | 'requests'>('timeline');
  const [stepType, setStepType] = useState('all');
  const { session, contextAgents } = detail;
  const agent =
    selected === 'main' || contextAgents.some(({ id }) => id === selected) ? selected : undefined;
  const kind =
    view === 'requests' ? 'generation' : SessionActivityStepFilterSchema.safeParse(stepType).data;
  const timeline = useInfiniteQuery({
    queryKey: ['workspace-session-activity', session.ref, 'timeline', agent, kind],
    queryFn: async ({ pageParam }) =>
      SessionActivityTimelineSchema.parse(
        await ipc.client.workspace.sessionActivity.timeline({
          ref: session.ref,
          agent,
          ...(kind && { kind }),
          ...(pageParam && { after: pageParam }),
        }),
      ),
    initialPageParam: undefined as TimelineCursor | undefined,
    getNextPageParam: (page) => page.nextStep,
    retry: (failureCount, error) => !timelineEndpointMissing(error) && failureCount < 3,
    refetchInterval: ({ state }) =>
      timelineEndpointMissing(state.error) ? false : sessionActivityRefreshIntervalMs,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: ({ state }) => (timelineEndpointMissing(state.error) ? false : 'always'),
    gcTime: 0,
  });
  const needsRestart = timelineEndpointMissing(timeline.error);
  const steps = timeline.data?.pages
    .flatMap((page) => page.steps)
    .filter(({ step }) => matchesSessionActivityStep(step, kind));
  const hasMore = timeline.hasNextPage;
  // Hook events identify the main agent but do not distinguish MCP from other tools.
  const liveTool =
    !kind && (!agent || agent === 'main') && session.status === 'running' ? detail.liveTool : null;
  return (
    <section aria-label={t('session-activity.execution-log')} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="bg-muted flex gap-0.5 rounded-lg p-0.5">
          {(['timeline', 'requests'] as const).map((item) => (
            <Button
              key={item}
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={view === item}
              className="aria-pressed:bg-background aria-pressed:text-foreground"
              onClick={() => setView(item)}
            >
              {t(
                item === 'timeline'
                  ? 'session-activity.timeline-view'
                  : 'session-activity.model-requests',
              )}
            </Button>
          ))}
        </div>
        {view === 'timeline' && (
          <Select value={stepType} onValueChange={setStepType}>
            <SelectTrigger
              aria-label={t('session-activity.timeline-step-type')}
              className="w-auto max-w-full gap-2"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('session-activity.all-steps')}</SelectItem>
              <SelectItem value="tool">{t('session-activity.step-tools')}</SelectItem>
              <SelectItem value="mcp">MCP</SelectItem>
              <SelectItem value="generation">{t('session-activity.generation')}</SelectItem>
              <SelectItem value="compaction">{t('session-activity.compaction')}</SelectItem>
            </SelectContent>
          </Select>
        )}
        {contextAgents.length > 0 && (
          <Select value={agent ?? 'all'} onValueChange={setSelected}>
            <SelectTrigger
              aria-label={t('session-activity.timeline-agent')}
              className="w-auto max-w-full gap-2"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('session-activity.all-agents')}</SelectItem>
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
      {timeline.isPending && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('session-activity.loading-details')}
        </p>
      )}
      {timeline.isError && (
        <div
          role="status"
          className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm"
        >
          {t(
            needsRestart
              ? 'session-activity.timeline-restart-manager'
              : 'session-activity.timeline-error',
          )}
          {!needsRestart && (
            <Button type="button" size="sm" variant="outline" onClick={() => timeline.refetch()}>
              {t('action.retry')}
            </Button>
          )}
        </div>
      )}
      {timeline.data?.pages.some((page) => page.incomplete) && (
        <p className="text-muted-foreground text-xs">{t('session-activity.timeline-incomplete')}</p>
      )}
      {liveTool && (
        <div
          role="status"
          className="bg-muted/50 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-sm"
        >
          <span className="text-muted-foreground text-xs">{t('session-activity.main-agent')}</span>
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
            {t('session-activity.progress-executing', { action: liveTool.label })}
          </span>
          <time
            className="text-muted-foreground ms-auto text-xs tabular-nums"
            dateTime={new Date(liveTool.observedAt).toISOString()}
          >
            {dateTime.format(liveTool.observedAt)}
          </time>
        </div>
      )}
      {!liveTool && steps?.length === 0 && (
        <p className="text-muted-foreground text-sm">
          {t(
            view === 'requests' && !agent
              ? 'session-activity.no-model-requests'
              : kind || agent
                ? 'session-activity.timeline-no-matches'
                : 'session-activity.timeline-empty',
          )}
        </p>
      )}
      {!!steps?.length && view === 'requests' && (
        <SessionRequestTable
          steps={steps}
          number={number}
          dateTime={dateTime}
          milliseconds={milliseconds}
        />
      )}
      {!!steps?.length && view === 'timeline' && (
        <ol className="divide-border divide-y border-y">
          {steps.map(({ agent: name, ref, step }) => (
            <li key={`${ref.id}:${step.id}`} className="space-y-1 py-2.5">
              <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-3 text-xs">
                <span>{name ?? t('session-activity.main-agent')}</span>
                {step.occurredAt !== null && (
                  <time dateTime={new Date(step.occurredAt).toISOString()} className="tabular-nums">
                    {dateTime.format(step.occurredAt)}
                  </time>
                )}
              </div>
              {step.kind === 'tool' ? (
                <ToolCallDisclosure
                  tool={step.tool}
                  sessionRef={ref}
                  dateTime={dateTime}
                  milliseconds={milliseconds}
                />
              ) : (
                <>
                  <p className="text-sm font-medium">
                    {step.kind === 'compaction'
                      ? t('session-activity.compaction')
                      : step.model || t('session-activity.generation')}
                  </p>
                  {step.kind === 'generation' && (
                    <dl className="text-muted-foreground flex flex-wrap gap-x-4 text-xs tabular-nums">
                      {(
                        [
                          ['output-tokens', step.output],
                          ['speed', step.tokensPerSecond],
                          ['first-token', step.firstTokenMs],
                        ] as const
                      ).map(([label, value]) =>
                        value === null ? null : (
                          <div key={label} className="flex gap-1">
                            <dt>{t(`session-activity.${label}`)}</dt>
                            <dd className="text-foreground">{number.format(value)}</dd>
                          </div>
                        ),
                      )}
                      {step.failed && (
                        <div className="text-destructive">
                          <dt className="sr-only">{t('session-activity.generation')}</dt>
                          <dd>{t('session-activity.generation-failed')}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      {hasMore && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={timeline.isFetchingNextPage}
          onClick={() => timeline.fetchNextPage()}
        >
          {timeline.isFetchingNextPage
            ? t('session-activity.loading-older')
            : t('session-activity.load-older')}
        </Button>
      )}
    </section>
  );
}
