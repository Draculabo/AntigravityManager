import { Check, ChevronDown, Circle, ListChecks } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/shared/ui/utils';
import type { SessionActivityDetail } from '../contracts';

function elapsedTime(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function SessionActivityProgress({ detail }: { detail: SessionActivityDetail }) {
  const { t, i18n } = useTranslation();
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const { session, overview } = detail;
  const progress = overview?.progress;
  const tasks = progress?.tasks ?? [];
  const steps = progress?.recentActivity ?? [];
  const running = session.status === 'running';
  const waiting = session.status === 'awaiting-confirmation';
  const active = running || waiting;
  const observedTool = running ? detail.liveTool : null;
  const phase = progress?.phase;
  const phaseStartedAt =
    observedTool?.observedAt ??
    (phase === 'tool' && detail.liveTool === null ? null : progress?.phaseStartedAtMs);
  const [now, setNow] = useState(Date.now);
  const startedAt = progress?.turnInFlight ? progress.startedAtMs : null;
  const timerStartedAt = startedAt ?? phaseStartedAt;
  useEffect(() => {
    if (!active || timerStartedAt == null) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, timerStartedAt]);
  const elapsedMs =
    active && startedAt != null
      ? Math.max(progress?.elapsedMs ?? 0, now - startedAt)
      : active || !progress?.turnInFlight
        ? progress?.elapsedMs
        : null;
  const toolCount = progress?.toolCount ?? 0;
  const subagents = detail.subagents ?? [];
  const activeStep = steps.find(({ status }) => status === 'running');
  const parsedTool = activeStep
    ? detail.turns.at(-1)?.tools?.find(({ id }) => id === activeStep.id)
    : undefined;
  const matchesObservation =
    observedTool &&
    parsedTool?.label === observedTool.label &&
    parsedTool.startedAt &&
    Date.parse(parsedTool.startedAt) >= observedTool.observedAt - 1_500;
  const pendingToolLabel = observedTool && !matchesObservation ? observedTool.label : null;
  const hasDetails =
    steps.length > 0 || tasks.length > 0 || subagents.length > 0 || !!pendingToolLabel;
  const open = manualOpen ?? running;

  if (!hasDetails && !active && elapsedMs == null) {
    return null;
  }

  const retryCount = progress?.retryCount ?? 0;
  const reason = running && phase === 'retrying' && progress?.retryReason;
  const phaseSeconds =
    active && phaseStartedAt != null ? Math.floor(Math.max(0, now - phaseStartedAt) / 1000) : null;
  const action = session.currentAction;
  const toolInFlight =
    running &&
    (matchesObservation ||
      (detail.liveTool === undefined &&
        phase === 'tool' &&
        action !== 'model' &&
        action !== 'background'));
  const preciseAction = action && !['model', 'tool', 'background'].includes(action) ? action : null;
  const statusLabel = t(`session-activity.status-${session.status}`);
  let headline = statusLabel;
  if (waiting && preciseAction) {
    headline = `${statusLabel} · ${preciseAction}`;
  } else if (pendingToolLabel) {
    headline = t('session-activity.progress-executing', { action: pendingToolLabel });
  } else if (toolInFlight && progress?.phaseDetail) {
    headline = t('session-activity.progress-executing', {
      action:
        preciseAction && preciseAction !== parsedTool?.label && !matchesObservation
          ? preciseAction
          : progress.phaseDetail,
    });
  } else if (running && preciseAction && (phase !== 'tool' || detail.liveTool !== null)) {
    headline = preciseAction;
  } else if (
    running &&
    (phase === 'thinking' ||
      phase === 'streaming' ||
      phase === 'retrying' ||
      phase === 'background' ||
      phase === 'subagent')
  ) {
    headline = t(`session-activity.progress-${phase}`);
  }

  const seconds = new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 1,
  });
  const counts = new Intl.NumberFormat(i18n.resolvedLanguage);
  const summary = (
    <>
      <ListChecks aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
      <span className="text-muted-foreground shrink-0 text-xs">
        {t('session-activity.task-progress')}
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]',
          running && 'text-info',
          waiting && 'text-warning',
        )}
      >
        {headline}
      </span>
      {running && phase === 'retrying' && retryCount > 0 && (
        <span className="text-warning text-xs tabular-nums">#{counts.format(retryCount)}</span>
      )}
      {phaseSeconds != null && phaseSeconds >= 3 && (
        <span className="text-muted-foreground text-xs tabular-nums">
          {seconds.format(phaseSeconds)}
        </span>
      )}
      {progress?.checklist && (
        <span
          className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs tabular-nums"
          aria-label={t('session-activity.progress-checklist')}
        >
          {counts.format(progress.checklist.completed)} / {counts.format(progress.checklist.total)}
        </span>
      )}
      {toolCount > 0 && (
        <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs tabular-nums">
          {t('session-activity.progress-tool-count', { value: counts.format(toolCount) })}
        </span>
      )}
      {elapsedMs != null && (
        <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
          {t('session-activity.progress-elapsed', { time: elapsedTime(elapsedMs) })}
        </span>
      )}
    </>
  );
  const summaryClass = 'flex flex-wrap items-center gap-2 px-3.5 py-2.5';
  const hasSteps = steps.length > 0 || Boolean(pendingToolLabel);
  const retryReason = reason ? t(`session-activity.progress-retry-reason-${reason}`) : null;
  if (!hasDetails) {
    return (
      <div className={cn('bg-card rounded-xl border', summaryClass)}>
        {summary}
        {retryReason && <p className="text-warning basis-full text-xs">{retryReason}</p>}
      </div>
    );
  }

  return (
    <details className="group bg-card rounded-xl border" open={open}>
      <summary
        className={cn(
          summaryClass,
          'focus-visible:outline-ring cursor-pointer list-none rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden',
        )}
        onClick={(event) => {
          event.preventDefault();
          setManualOpen(!open);
        }}
      >
        {summary}
        <ChevronDown
          aria-hidden="true"
          className="text-muted-foreground size-4 shrink-0 group-open:rotate-180"
        />
      </summary>
      <div className="border-border space-y-2.5 border-t px-3.5 py-2.5">
        {retryReason && <p className="text-warning text-xs">{retryReason}</p>}
        {(hasSteps || tasks.length > 0) && (
          <div className={cn(hasSteps && tasks.length > 0 && 'grid gap-3 md:grid-cols-2 md:gap-4')}>
            {hasSteps && (
              <ol aria-label={t('session-activity.progress-recent-steps')} className="space-y-1.5">
                {steps.map((step) => {
                  const inFlight = toolInFlight && step.status === 'running';
                  const finished = step.status === 'complete';
                  return (
                    <li key={step.id} className="flex items-start gap-2 text-sm">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-1.5 size-2 shrink-0 rounded-full',
                          inFlight
                            ? 'bg-info ring-info-soft ring-2'
                            : finished
                              ? 'bg-success'
                              : 'bg-muted-foreground',
                        )}
                      />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{step.label}</span>
                      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                        {inFlight
                          ? t('session-activity.task-running')
                          : step.durationMs != null
                            ? seconds.format(step.durationMs / 1000)
                            : finished
                              ? t('session-activity.task-complete')
                              : null}
                      </span>
                    </li>
                  );
                })}
                {pendingToolLabel && (
                  <li className="flex items-start gap-2 text-sm">
                    <span
                      aria-hidden="true"
                      className="bg-info ring-info-soft mt-1.5 size-2 shrink-0 rounded-full ring-2"
                    />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {pendingToolLabel}
                    </span>
                    <span className="text-info shrink-0 text-xs">
                      {t('session-activity.task-running')}
                    </span>
                  </li>
                )}
              </ol>
            )}
            {tasks.length > 0 && (
              <section
                aria-label={t('session-activity.progress-checklist')}
                className={cn(
                  'space-y-1.5',
                  hasSteps &&
                    'border-border border-t pt-2.5 md:border-t-0 md:border-l md:pt-0 md:pl-4',
                )}
              >
                {hasSteps && (
                  <h4 className="text-muted-foreground text-xs font-medium">
                    {t('session-activity.progress-checklist')}
                  </h4>
                )}
                <ul className="space-y-1.5">
                  {tasks.map((task, index) => {
                    const status = task.status === 'running' && !active ? 'pending' : task.status;
                    const Icon = status === 'complete' ? Check : Circle;
                    return (
                      <li key={index} className="flex items-start gap-2 text-sm">
                        <Icon
                          aria-hidden="true"
                          className={cn(
                            'mt-0.5 size-4 shrink-0',
                            status === 'complete'
                              ? 'text-success'
                              : status === 'running'
                                ? 'text-info'
                                : 'text-muted-foreground',
                          )}
                        />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {task.title}
                        </span>
                        <span className="text-muted-foreground shrink-0 text-xs">
                          {t(`session-activity.task-${status}`)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        )}
        {subagents.length > 0 && (
          <section
            aria-label={t('session-activity.subagents')}
            className="border-border space-y-1.5 border-t pt-2"
          >
            <h4 className="text-muted-foreground text-xs font-medium">
              {t('session-activity.subagents')}
            </h4>
            <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {subagents.map((agent, index) => {
                const action = agent.id
                  ? detail.subagentMetrics?.find(({ id }) => id === agent.id)?.currentAction
                  : null;
                return (
                  <li
                    key={agent.id ?? `${agent.name}:${index}`}
                    className="flex items-baseline gap-1.5 text-sm"
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {agent.name}
                      {agent.status === 'running' && action && (
                        <span className="text-muted-foreground"> · {action}</span>
                      )}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 text-xs',
                        agent.status === 'running' ? 'text-info' : 'text-muted-foreground',
                      )}
                    >
                      {t(`session-activity.subagent-${agent.status}`)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </details>
  );
}
