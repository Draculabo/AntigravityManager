import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useTrafficSource } from '../traffic-source';
import type { LocalClient } from '../native-traffic-data';
import type { UsageActivityInput } from '../../audit/usage-trends.schema';
import { TrafficActivityHeatmap } from './TrafficActivityHeatmap';

export function TrafficRequestActivity({
  filters,
  localClient,
}: {
  filters: UsageActivityInput['filters'];
  localClient?: LocalClient;
}) {
  const { t } = useTranslation();
  const traffic = useTrafficSource();
  const input = { filters };
  const activity = useQuery({
    queryKey: [traffic.source, 'usage-activity', input, localClient],
    queryFn: ({ signal }) => traffic.activity(input, localClient, signal),
    staleTime: 30_000,
    refetchInterval: filters.usageAsOf === undefined ? 60_000 : false,
  });

  return (
    <section
      className="mx-auto w-full min-w-0 basis-full text-xs"
      aria-label={t('traffic.trends.activity-title')}
    >
      {activity.isError ? (
        <div role="alert" className="text-muted-foreground flex items-center gap-2 py-2">
          {t('traffic.trends.activity-unavailable')}
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              activity.refetch();
            }}
          >
            {t('action.retry')}
          </Button>
        </div>
      ) : (
        <details className="group bg-card border-border rounded-lg border">
          <summary className="hover:bg-muted/40 focus-visible:ring-ring flex cursor-default list-none items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium focus-visible:ring-2 focus-visible:outline-none">
            <span className="text-foreground">{t('traffic.trends.activity-title')}</span>
            <ChevronDown
              className="text-muted-foreground size-3.5 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="border-border/70 border-t px-3 pb-3">
            {activity.data ? (
              <TrafficActivityHeatmap days={activity.data} />
            ) : (
              <p role="status" className="text-muted-foreground py-2">
                {t('traffic.usage-loading')}
              </p>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
