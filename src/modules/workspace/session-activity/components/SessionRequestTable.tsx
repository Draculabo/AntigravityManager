import { ChevronRight } from 'lucide-react';
import { Fragment, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { cn } from '@/shared/ui/utils';
import type { SessionActivityTimeline } from '../contracts';

export function SessionRequestTable({
  steps,
  number,
  dateTime,
  milliseconds,
}: {
  steps: SessionActivityTimeline['steps'];
  number: Intl.NumberFormat;
  dateTime: Intl.DateTimeFormat;
  milliseconds: Intl.NumberFormat;
}) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState<string | null>(null);
  const panelId = useId();
  const seconds = new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 2,
  });
  const formatTime = (value: number | null | undefined) => {
    if (value == null) {
      return '—';
    }
    return value >= 1000
      ? seconds.format(value / 1000)
      : t('session-activity.request-milliseconds', { value: milliseconds.format(value) });
  };
  const formatSpeed = (value: number | null | undefined) =>
    value == null ? '—' : t('session-activity.speed-per-second', { value: number.format(value) });

  return (
    <div className="border-border overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <caption className="sr-only">{t('session-activity.model-requests')}</caption>
        <thead className="bg-muted/50 text-muted-foreground text-xs">
          <tr>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('session-activity.request-model')}
            </th>
            <th scope="col" className="px-3 py-2 text-end font-medium">
              {t('session-activity.request-first-token')}
            </th>
            <th scope="col" className="px-3 py-2 text-end font-medium">
              {t('session-activity.request-streaming-speed')}
            </th>
            <th scope="col" className="px-3 py-2 text-end font-medium">
              {t('session-activity.request-total-time')}
            </th>
            <th scope="col" className="px-3 py-2 text-end font-medium">
              {t('session-activity.output-tokens')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {steps.map(({ ref, agent, step }, index) => {
            if (step.kind !== 'generation') {
              return null;
            }
            const key = `${ref.id}:${step.id}`;
            const open = key === expanded;
            const detailsId = `${panelId}-${index}`;
            return (
              <Fragment key={key}>
                <tr className={cn('align-top', open && 'bg-muted/30')}>
                  <td className="px-2 py-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-expanded={open}
                      aria-controls={open ? detailsId : undefined}
                      className="h-auto max-w-full justify-start px-1 py-1.5 text-start whitespace-normal"
                      onClick={() => setExpanded(open ? null : key)}
                    >
                      <ChevronRight
                        aria-hidden="true"
                        className={cn('size-3.5 shrink-0', open && 'rotate-90')}
                      />
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {step.model || t('session-activity.generation')}
                      </span>
                    </Button>
                    <div className="text-muted-foreground flex flex-wrap gap-x-2 ps-6 text-xs">
                      <span>{agent ?? t('session-activity.main-agent')}</span>
                      {step.occurredAt !== null && (
                        <time dateTime={new Date(step.occurredAt).toISOString()}>
                          {dateTime.format(step.occurredAt)}
                        </time>
                      )}
                      {step.failed && (
                        <span className="text-destructive">
                          {t('session-activity.generation-failed')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-end whitespace-nowrap tabular-nums">
                    {formatTime(step.firstTokenMs)}
                  </td>
                  <td className="px-3 py-3 text-end whitespace-nowrap tabular-nums">
                    {formatSpeed(step.timing?.streamingTokensPerSecond)}
                  </td>
                  <td className="px-3 py-3 text-end whitespace-nowrap tabular-nums">
                    {formatTime(step.timing?.durationMs)}
                  </td>
                  <td className="px-3 py-3 text-end tabular-nums">{number.format(step.output)}</td>
                </tr>
                {open && (
                  <tr id={detailsId}>
                    <td colSpan={5} className="bg-muted/20 px-4 py-3">
                      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                        {(
                          [
                            ['request-streaming-time', formatTime(step.timing?.streamingMs)],
                            [
                              'request-overall-speed',
                              formatSpeed(step.timing?.requestTokensPerSecond),
                            ],
                          ] as const
                        ).map(([label, value]) => (
                          <div
                            key={label}
                            className="flex flex-wrap justify-between gap-x-3 text-xs"
                          >
                            <dt className="text-muted-foreground">
                              {t(`session-activity.${label}`)}
                            </dt>
                            <dd className="font-medium tabular-nums">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
