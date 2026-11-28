import { useQuery } from '@tanstack/react-query';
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
    <section className="min-w-0 basis-full text-xs" aria-label={t('traffic.trends.activity-title')}>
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
      ) : activity.data ? (
        <TrafficActivityHeatmap days={activity.data} />
      ) : (
        <p role="status" className="text-muted-foreground py-2">
          {t('traffic.usage-loading')}
        </p>
      )}
    </section>
  );
}
