import { Activity, ListTree, MessageSquareText } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { SessionActivityDetail } from '../contracts';
import { ConversationSearch } from './ConversationSearch';
import { SessionActivityOverview } from './SessionActivityOverview';
import { SessionExecutionLog } from './SessionExecutionLog';

const panelClass = 'mt-0 min-h-0 flex-1 px-4 pt-5 pb-6 sm:px-6 lg:overflow-y-auto';
const tabClass =
  'rounded-none border-b-2 border-transparent bg-transparent! px-2.5 shadow-none! data-[state=active]:border-primary data-[state=active]:text-primary';

export function SessionActivityDetailPanel({
  detail,
  olderTurns,
  number,
  percent,
}: {
  detail: SessionActivityDetail;
  olderTurns: ReactNode;
  number: Intl.NumberFormat;
  percent: Intl.NumberFormat;
}) {
  const { t, i18n } = useTranslation();
  const { turns } = detail;
  const conversationTurns = useRef<HTMLOListElement>(null);
  const mostRecentTurns = [...turns].reverse();
  const toolDate = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    dateStyle: 'short',
    timeStyle: 'medium',
  });
  const toolMilliseconds = new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit',
    unit: 'millisecond',
    maximumFractionDigits: 2,
  });

  return (
    <Tabs defaultValue="overview" className="@container flex min-h-0 flex-1 flex-col">
      <TabsList
        aria-label={t('session-activity.details')}
        className="bg-card border-border flex h-auto min-h-10 w-full shrink-0 flex-wrap justify-start rounded-none border-b px-2 py-0 sm:px-4"
      >
        <TabsTrigger value="overview" className={tabClass}>
          <Activity aria-hidden="true" className="mr-1.5 hidden size-4 sm:block" />
          {t('session-activity.overview')}
        </TabsTrigger>
        <TabsTrigger value="conversation" className={tabClass}>
          <MessageSquareText aria-hidden="true" className="mr-1.5 hidden size-4 sm:block" />
          {t('session-activity.conversation')}
        </TabsTrigger>
        <TabsTrigger value="timeline" className={tabClass}>
          <ListTree aria-hidden="true" className="mr-1.5 hidden size-4 sm:block" />
          {t('session-activity.execution-log')}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="overview" className={panelClass}>
        <SessionActivityOverview detail={detail} number={number} percent={percent} />
      </TabsContent>

      <TabsContent value="conversation" className={panelClass}>
        {turns.length === 0 && (
          <p className="text-muted-foreground text-sm">{t('session-activity.no-turns')}</p>
        )}
        {turns.length > 0 && (
          <ConversationSearch
            turns={mostRecentTurns}
            number={number}
            openTurn={(turnNumber) => {
              const heading = conversationTurns.current?.querySelector<HTMLElement>(
                `[data-conversation-turn="${turnNumber}"]`,
              );
              heading?.focus({ preventScroll: true });
              heading?.scrollIntoView({ block: 'nearest' });
            }}
          />
        )}
        <ol ref={conversationTurns} className="divide-border divide-y">
          {mostRecentTurns.map((turn) => {
            const turnStats = [
              ['input-tokens', turn.input],
              ['output-tokens', turn.output],
              ['cached-tokens', turn.cache],
              ['speed', turn.tokensPerSecond],
              ['first-token', turn.firstTokenMs],
            ] as const;
            return (
              <li key={turn.number} className="space-y-3 py-4 first:pt-0">
                <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-3 text-xs">
                  <h3
                    data-conversation-turn={turn.number}
                    tabIndex={-1}
                    className="text-foreground font-semibold"
                  >
                    {t('session-activity.turn', { number: number.format(turn.number) })}
                  </h3>
                  {turn.account && <span className="[overflow-wrap:anywhere]">{turn.account}</span>}
                </div>
                {turn.prompt && (
                  <p className="bg-muted max-w-[72ch] rounded-lg px-3 py-2.5 text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
                    {turn.prompt}
                  </p>
                )}
                <div className="max-w-[72ch] space-y-1 px-3">
                  <p className="text-muted-foreground text-xs font-medium">AGY</p>
                  {turn.response ? (
                    <p className="text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
                      {turn.response}
                    </p>
                  ) : (
                    <p className="text-muted-foreground text-sm">
                      {t('session-activity.no-recorded-reply')}
                    </p>
                  )}
                </div>
                <dl className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
                  {turnStats.map(([label, value]) =>
                    value === null ? null : (
                      <div key={label} className="flex gap-1">
                        <dt>{t(`session-activity.${label}`)}</dt>
                        <dd className="text-foreground font-medium">{number.format(value)}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </li>
            );
          })}
        </ol>
        {olderTurns}
      </TabsContent>

      <TabsContent value="timeline" className={panelClass}>
        <SessionExecutionLog
          detail={detail}
          number={number}
          dateTime={toolDate}
          milliseconds={toolMilliseconds}
        />
      </TabsContent>
    </Tabs>
  );
}
