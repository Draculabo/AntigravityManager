import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ipc } from '@/ipc/manager';
import type { SessionActivityRef, SessionActivityTool } from '../contracts';

function ToolOutputPreview({
  sessionRef,
  toolId,
}: {
  sessionRef: SessionActivityRef;
  toolId: string;
}) {
  const { t } = useTranslation();
  const output = useQuery({
    queryKey: ['workspace-session-activity', sessionRef, 'tool-preview', toolId],
    queryFn: () => ipc.client.workspace.sessionActivity.toolPreview({ ref: sessionRef, toolId }),
    gcTime: 0,
    retry: false,
  });
  if (output.isPending) {
    return <p role="status">{t('session-activity.loading-details')}</p>;
  }
  if (output.isError) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="status">{t('session-activity.tool-output-error')}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => output.refetch()}>
          {t('action.retry')}
        </Button>
      </div>
    );
  }
  if (output.data.state !== 'available') {
    return <p>{t(`session-activity.tool-output-${output.data.state}`)}</p>;
  }
  return (
    <section aria-label={t('session-activity.tool-output-preview')} className="space-y-1.5">
      <p className="font-medium">{t('session-activity.tool-output-preview')}</p>
      <pre className="bg-card text-foreground max-h-64 overflow-auto rounded-md border px-2.5 py-2 text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
        <code>{output.data.text}</code>
      </pre>
    </section>
  );
}

export function ToolCallDisclosure({
  tool,
  sessionRef,
  dateTime,
  milliseconds,
}: {
  tool: SessionActivityTool;
  sessionRef: SessionActivityRef;
  dateTime: Intl.DateTimeFormat;
  milliseconds: Intl.NumberFormat;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const facts = [
    ['tool-started-at', tool.startedAt && dateTime.format(new Date(tool.startedAt))],
    ['tool-completed-at', tool.completedAt && dateTime.format(new Date(tool.completedAt))],
    ['tool-duration', tool.durationMs === null ? null : milliseconds.format(tool.durationMs)],
  ] as const;
  const hasTiming = facts.some(([, value]) => value !== null);

  return (
    <details
      className="group open:bg-muted/50 rounded-md"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="hover:bg-muted focus-visible:ring-ring flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1.5 text-sm focus-visible:ring-2 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="text-muted-foreground size-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {tool.kind === 'mcp' ? `MCP · ${tool.label}` : tool.label}
        </span>
        {tool.description && (
          <span className="text-muted-foreground min-w-0 truncate text-xs group-open:hidden">
            {tool.description}
          </span>
        )}
      </summary>
      <div className="text-muted-foreground space-y-2 px-7 pt-1 pb-3 text-xs">
        {tool.description && (
          <p className="text-foreground [overflow-wrap:anywhere]">{tool.description}</p>
        )}
        {hasTiming && (
          <dl className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
            {facts.map(([label, value]) =>
              value === null ? null : (
                <div key={label}>
                  <dt>{t(`session-activity.${label}`)}</dt>
                  <dd className="text-foreground font-medium">{value}</dd>
                </div>
              ),
            )}
          </dl>
        )}
        {expanded && tool.outputRecorded && tool.id && (
          <ToolOutputPreview sessionRef={sessionRef} toolId={tool.id} />
        )}
        {!tool.description && !hasTiming && !tool.outputRecorded && (
          <p>{t('session-activity.tool-details-unavailable')}</p>
        )}
      </div>
    </details>
  );
}
