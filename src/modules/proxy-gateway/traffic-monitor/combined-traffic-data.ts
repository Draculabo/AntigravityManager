import type { NativeTrafficSnapshot } from '@/modules/workspace/session-activity/contracts';
import type { TrafficAuditListInput, TrafficAuditListResult } from '../audit/traffic-audit.types';
import type { UsageActivityDay } from '../audit/usage-trends.schema';
import {
  USAGE_OVERVIEW_LIMIT,
  USAGE_SESSION_ATTEMPTS_LIMIT,
  type UsageOverviewInput,
  type UsageOverviewMetrics,
  type UsageOverviewResult,
} from '../audit/usage-overview.schema';
import {
  localTrafficList,
  localUsageOverview,
  type LocalClient,
  type TrafficRequestRow,
} from './native-traffic-data';

type MarkLocal<T> = T & { local?: true };
type Ranked = UsageOverviewResult['models'];
type MarkRank<T extends Ranked> = Omit<T, 'rows'> & { rows: MarkLocal<T['rows'][number]>[] };
type Analytics = NonNullable<UsageOverviewResult['analytics']>;
type Series = NonNullable<UsageOverviewResult['series']>[number];
export type TrafficUsageResult = Omit<
  UsageOverviewResult,
  'models' | 'sessions' | 'analytics' | 'series'
> & {
  models: MarkRank<Ranked>;
  sessions: MarkRank<UsageOverviewResult['sessions']>;
  analytics?: Omit<Analytics, 'clients'> & { clients: MarkRank<Ranked> };
  series?: MarkLocal<Series>[];
};

export async function combinedTrafficList(
  snapshot: NativeTrafficSnapshot,
  input: TrafficAuditListInput,
  readGateway: (input: TrafficAuditListInput) => Promise<TrafficAuditListResult>,
  localClient?: LocalClient,
): Promise<{ items: TrafficRequestRow[]; total: number }> {
  if (localClient) {
    return localTrafficList(snapshot, input, localClient);
  }
  const end = input.offset + input.limit;
  const native = localTrafficList(snapshot, { ...input, offset: 0, limit: end });
  if (!native.total) {
    return readGateway(input);
  }
  const gatewayStart = Math.max(0, input.offset - native.total);
  const through = input.to ?? Date.now();
  const gateway: TrafficRequestRow[] = [];
  let total = 0;
  while (gatewayStart + gateway.length < end) {
    const offset = gatewayStart + gateway.length;
    const page = await readGateway({
      ...input,
      to: through,
      offset,
      limit: Math.min(200, end - offset),
    });
    total = page.total;
    gateway.push(...page.items);
    if (!page.items.length || gatewayStart + gateway.length >= total) {
      break;
    }
  }
  const items = [...gateway, ...native.items].sort(
    (left, right) => right.timestamp - left.timestamp,
  );
  return {
    items: items.slice(input.offset - gatewayStart, end - gatewayStart),
    total: total + native.total,
  };
}

function sumMetrics(
  gateway: UsageOverviewMetrics,
  native: UsageOverviewMetrics,
): UsageOverviewMetrics {
  const peak = gateway.peakInputTokens ?? native.peakInputTokens;
  const combined: UsageOverviewMetrics = {
    ...gateway,
    requests: gateway.requests + native.requests,
    attempts: gateway.attempts + native.attempts,
    retriedRequests: gateway.retriedRequests + native.retriedRequests,
    failedRequests: gateway.failedRequests + native.failedRequests,
    incompleteRequests: gateway.incompleteRequests + native.incompleteRequests,
    inputTokens: gateway.inputTokens + native.inputTokens,
    peakInputTokens: peak === null ? null : Math.max(peak, native.peakInputTokens ?? 0),
    outputTokens: gateway.outputTokens + native.outputTokens,
    cacheReadTokens: gateway.cacheReadTokens + native.cacheReadTokens,
    cacheInputTokens: gateway.cacheInputTokens + native.cacheInputTokens,
    cacheMeasuredAttempts: gateway.cacheMeasuredAttempts + native.cacheMeasuredAttempts,
    reasoningTokens: gateway.reasoningTokens + native.reasoningTokens,
    reasoningMeasuredAttempts: gateway.reasoningMeasuredAttempts + native.reasoningMeasuredAttempts,
  };
  if (gateway.estimatedCostUsd !== undefined || native.estimatedCostUsd !== undefined) {
    combined.estimatedCostUsd = (gateway.estimatedCostUsd ?? 0) + (native.estimatedCostUsd ?? 0);
  }
  if (gateway.pricedAttempts !== undefined || native.pricedAttempts !== undefined) {
    combined.pricedAttempts = (gateway.pricedAttempts ?? 0) + (native.pricedAttempts ?? 0);
  }
  return combined;
}

function rankRows<T extends Ranked['rows'][number]>(
  gateway: T[],
  native: T[],
  sort: UsageOverviewInput['sort'],
): MarkLocal<T>[] {
  return [...gateway, ...native.map((row): MarkLocal<T> => ({ ...row, local: true }))].sort(
    (a, b) => {
      const requests = b.requests - a.requests;
      const tokens = b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens);
      const name = (a.key ?? '').localeCompare(b.key ?? '');
      if (sort === 'name') {
        return name;
      }
      if (sort === 'cost') {
        return (
          (b.estimatedCostUsd ?? 0) - (a.estimatedCostUsd ?? 0) ||
          (b.pricedAttempts ?? 0) - (a.pricedAttempts ?? 0) ||
          name
        );
      }
      return sort === 'requests' ? requests || tokens || name : tokens || requests || name;
    },
  );
}

export async function combinedUsageOverview(
  snapshot: NativeTrafficSnapshot,
  input: UsageOverviewInput,
  readGateway: (input: UsageOverviewInput) => Promise<UsageOverviewResult>,
): Promise<TrafficUsageResult> {
  const offset = input.sessionOffset ?? 0;
  const base = {
    ...input,
    to: Math.min(input.to, snapshot.asOf),
    ...(input.sessionOffset !== undefined && { sessionOffset: 0 }),
  };
  if (base.to < base.from) {
    return localUsageOverview(snapshot, base);
  }
  let gateway = await readGateway(base);
  if (base.allRetained && base.from === 0) {
    const first = snapshot.records.reduce(
      (from, record) => Math.min(from, record.timestamp),
      gateway.from,
    );
    if (first < gateway.from) {
      base.from = Math.max(1, first);
      gateway = await readGateway(base);
    }
  }
  const aligned = { ...base, from: gateway.from, to: gateway.to };
  const native = localUsageOverview(snapshot, aligned);
  const gatewaySessions = [...gateway.sessions.rows];
  const nativeSessions = [...native.sessions.rows];
  let gatewayMore = gateway.sessions.truncated;
  let nativeMore = native.sessions.truncated;
  for (let next = USAGE_OVERVIEW_LIMIT; next <= offset; next += USAGE_OVERVIEW_LIMIT) {
    if (gatewayMore) {
      const { sessions } = await readGateway({
        ...aligned,
        includeAnalytics: false,
        sessionOffset: next,
      });
      gatewaySessions.push(...sessions.rows);
      gatewayMore = sessions.truncated;
    }
    if (nativeMore) {
      const { sessions } = localUsageOverview(snapshot, {
        ...aligned,
        includeAnalytics: false,
        sessionOffset: next,
      });
      nativeSessions.push(...sessions.rows);
      nativeMore = sessions.truncated;
    }
  }
  const models = rankRows(gateway.models.rows, native.models.rows, input.sort);
  const sessions = rankRows(gatewaySessions, nativeSessions, input.sort);
  const sessionAttempts = mergeSessionAttempts(gateway.sessionAttempts, native.sessionAttempts);
  const byTime = new Map(native.buckets.map((bucket) => [bucket.timestamp, bucket]));
  const series = [
    ...(gateway.series ?? []),
    ...(native.series ?? []).map((row): MarkLocal<Series> => ({ ...row, local: true })),
  ];
  const seriesTokens = (row: Series) =>
    row.points.reduce((n, point) => n + point.inputTokens + point.outputTokens, 0);
  series.sort((a, b) => seriesTokens(b) - seriesTokens(a));
  const localAnalytics = native.analytics;
  const gatewayAnalytics = gateway.analytics;
  return {
    ...gateway,
    totals: sumMetrics(gateway.totals, native.totals),
    buckets: gateway.buckets.map((bucket) => {
      const local = byTime.get(bucket.timestamp);
      return local ? { ...sumMetrics(bucket, local), timestamp: bucket.timestamp } : bucket;
    }),
    models: {
      rows: models.slice(0, USAGE_OVERVIEW_LIMIT),
      truncated:
        gateway.models.truncated || native.models.truncated || models.length > USAGE_OVERVIEW_LIMIT,
    },
    sessions: {
      rows: sessions.slice(offset, offset + USAGE_OVERVIEW_LIMIT),
      truncated: gatewayMore || nativeMore || sessions.length > offset + USAGE_OVERVIEW_LIMIT,
    },
    ...(sessionAttempts && { sessionAttempts }),
    series: series.slice(0, 6),
    analytics:
      gatewayAnalytics && localAnalytics
        ? {
            ...gatewayAnalytics,
            clients: {
              rows: rankRows(
                gatewayAnalytics.clients.rows,
                localAnalytics.clients.rows,
                input.sort,
              ).slice(0, USAGE_OVERVIEW_LIMIT),
              truncated: gatewayAnalytics.clients.truncated || localAnalytics.clients.truncated,
            },
            activity: combinedHourlyActivity(gatewayAnalytics.activity, localAnalytics.activity),
          }
        : (gatewayAnalytics ??
          (localAnalytics && {
            ...localAnalytics,
            clients: {
              ...localAnalytics.clients,
              rows: localAnalytics.clients.rows.map((row) => ({ ...row, local: true as const })),
            },
          })),
  };
}

function mergeSessionAttempts(
  gateway: UsageOverviewResult['sessionAttempts'],
  native: UsageOverviewResult['sessionAttempts'],
) {
  if (!gateway && !native) {
    return undefined;
  }
  const rows = [...(gateway?.rows ?? []), ...(native?.rows ?? [])]
    .sort(
      (left, right) =>
        right.timestamp - left.timestamp || right.attemptId.localeCompare(left.attemptId),
    )
    .slice(0, USAGE_SESSION_ATTEMPTS_LIMIT)
    .reverse();
  return {
    rows,
    truncated:
      Boolean(gateway?.truncated || native?.truncated) ||
      (gateway?.rows.length ?? 0) + (native?.rows.length ?? 0) > USAGE_SESSION_ATTEMPTS_LIMIT,
  };
}

function combinedHourlyActivity(gateway: Analytics['activity'], native: Analytics['activity']) {
  const hours = new Map<string, Analytics['activity'][number]>();
  for (const item of [...gateway, ...native]) {
    const key = `${item.day}:${item.hour}`;
    hours.set(key, { ...item, requests: item.requests + (hours.get(key)?.requests ?? 0) });
  }
  return [...hours.values()].sort((a, b) => a.day - b.day || a.hour - b.hour);
}

export function combinedTrafficActivity(gateway: UsageActivityDay[], native: UsageActivityDay[]) {
  if (!gateway.length) {
    return native;
  }
  const byDate = new Map(native.map((day) => [day.date, day]));
  return gateway.map((day) => {
    const local = byDate.get(day.date);
    if (!local) {
      return day;
    }
    return {
      ...day,
      requests: day.requests + local.requests,
      attempts: day.attempts + local.attempts,
      incompleteRequests: day.incompleteRequests + local.incompleteRequests,
      observedTokens:
        day.observedTokens === null && local.observedTokens === null
          ? null
          : (day.observedTokens ?? 0) + (local.observedTokens ?? 0),
    };
  });
}
