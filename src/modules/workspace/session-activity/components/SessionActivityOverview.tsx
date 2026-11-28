import type { SessionActivityDetail } from '../contracts';
import { SessionActivityProgress } from './SessionActivityProgress';
import { SessionActivityStatistics } from './SessionActivityStatistics';
import { SessionContextSection } from './SessionContextSection';
import { SubagentSummary } from './SubagentSummary';

export function SessionActivityOverview({
  detail,
  number,
  percent,
}: {
  detail: SessionActivityDetail;
  number: Intl.NumberFormat;
  percent: Intl.NumberFormat;
}) {
  return (
    <div className="space-y-4">
      <SessionActivityProgress detail={detail} />
      <div className="grid items-start gap-4 @min-[46rem]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="bg-card min-w-0 overflow-hidden rounded-xl border [&>section+section]:border-t">
          <SessionContextSection
            session={detail.session}
            overview={detail.overview}
            contextAgents={detail.contextAgents}
            number={number}
            percent={percent}
          />
          <SubagentSummary
            subagents={detail.subagents}
            metrics={detail.subagentMetrics}
            number={number}
            percent={percent}
          />
        </div>
        <SessionActivityStatistics detail={detail} number={number} percent={percent} />
      </div>
    </div>
  );
}
