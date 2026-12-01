import { addDays, startOfDay } from 'date-fns';
import { getQuotaModelFamilyId } from '@/modules/cloud-account/public';
import type { NativeTrafficSnapshot } from '@/modules/workspace/session-activity/contracts';
import { getPublicModelDisplayName } from '../antigravity/model-catalog';
import { getDeclaredContextWindow } from '../antigravity/ModelSpecs';
import type {
  TrafficAuditDetail,
  TrafficAuditListInput,
  TrafficAuditSummary,
} from '../audit/traffic-audit.types';
import {
  USAGE_OVERVIEW_LIMIT,
  USAGE_SESSION_ATTEMPTS_LIMIT,
  type UsageOverviewInput,
  type UsageOverviewMetrics,
  type UsageOverviewResult,
} from '../audit/usage-overview.schema';
import { USAGE_ACTIVITY_WEEKS, type UsageActivityDay } from '../audit/usage-trends.schema';
import {
  AUDIT_SESSION_OPTIONS_LIMIT,
  type AuditSessionOptionsInput,
  type AuditSessionOptionsResult,
} from '../audit/audit-session-options.schema';
import { resolveUsagePrices } from '../audit/audit-usage-default-prices';
import type { UsagePrice } from '../audit/usage-overview.schema';

type Record = NativeTrafficSnapshot['records'][number];
export type LocalClient = Record['storage'];
export type TrafficRequestRow = TrafficAuditSummary & { localClient?: LocalClient };
type Filters = Partial<TrafficAuditListInput> & { localClient?: LocalClient };
const day = 86_400_000;
const hour = 3_600_000;
export const localClients = ['desktop', 'ide', 'cli'] as const satisfies readonly LocalClient[];

export function localClientLabel(client: string) {
  switch (client) {
    case 'desktop':
      return 'session-activity.client-app-or-ide';
    case 'ide':
      return 'session-activity.client-ide';
    case 'cli':
      return 'session-activity.client-cli';
    default:
      return 'traffic.unknown';
  }
}

function outcome(record: Record): TrafficAuditSummary['outcome'] {
  return record.status === 'error' ? 'upstream_error' : 'completed';
}

function filter({ records, asOf }: NativeTrafficSnapshot, input: Filters) {
  const model = input.attemptModel ?? input.model;
  const to = Math.min(input.to ?? asOf, input.usageAsOf ?? asOf, asOf);
  const search = input.search?.trim().toLowerCase();
  if (
    (input.trafficClass && input.trafficClass !== 'model') ||
    input.accountId ||
    input.attemptAccountId ||
    input.protocol ||
    input.tokenId ||
    input.client ||
    (input.statusMode && input.statusMode !== 'all' && input.statusMode !== 'no-status') ||
    (input.modality && input.modality !== 'unknown') ||
    input.usageState === 'retried'
  ) {
    return [];
  }
  return records.filter(
    (record) =>
      record.timestamp >= (input.from ?? 0) &&
      record.timestamp <= to &&
      (!input.sessionId || record.sessionId === input.sessionId) &&
      (!input.requestId || record.id === input.requestId) &&
      (!input.localClient || record.storage === input.localClient) &&
      (!model || record.model === model) &&
      (!input.modelFamily ||
        (record.model && getQuotaModelFamilyId(record.model) === input.modelFamily)) &&
      (input.usageState !== 'failed' || record.status === 'error') &&
      (!search ||
        [record.id, record.sessionId, record.model].some((value) =>
          value?.toLowerCase().includes(search),
        )),
  );
}

function summary(record: Record): TrafficRequestRow {
  return {
    id: record.id,
    timestamp: record.timestamp,
    attemptCount: 1,
    failedAttemptCount: Number(record.status === 'error'),
    attributedAccountId: null,
    localClient: record.storage,
    completedAt: null,
    durationMs: record.duration,
    hasImageOutput: null,
    hasTextOutput: null,
    inputTokens: record.input,
    mappedModel: null,
    method: '—',
    model: record.model,
    outcome: outcome(record),
    outputTokens: record.output,
    physicalModel: record.model,
    physicalModelFamily: record.model ? getQuotaModelFamilyId(record.model) : null,
    protocol: '—',
    recordKind: 'request',
    status: null,
    trafficClass: 'model',
    url: '—',
  };
}

export function localTrafficList(
  snapshot: NativeTrafficSnapshot,
  input: TrafficAuditListInput,
  localClient?: LocalClient,
) {
  const records = filter(snapshot, { ...input, localClient }).sort(latestFirst);
  return {
    items: records.slice(input.offset, input.offset + input.limit).map(summary),
    total: records.length,
  };
}

export function localTrafficDetail(
  snapshot: NativeTrafficSnapshot,
  id: string,
): TrafficAuditDetail | null {
  const record = snapshot.records.find((item) => item.id === id);
  if (!record) {
    return null;
  }
  const {
    attemptCount: _attemptCount,
    failedAttemptCount: _failedAttemptCount,
    localClient: _localClient,
    ...request
  } = summary(record);
  return {
    recordKind: 'request',
    attempts: [
      {
        id: record.id,
        parentId: record.id,
        timestamp: record.timestamp,
        attemptIndex: 1,
        accountId: null,
        accountIdHash: null,
        completedAt: null,
        durationMs: record.duration,
        endpoint: '—',
        error: null,
        model: record.model,
        operation: '',
        outcome: outcome(record),
        requestHeaders: '{}',
        responseHeaders: null,
        responsePartial: false,
        status: null,
      },
    ],
    bodies: [],
    request: {
      ...request,
      cachedTokens: record.cache,
      reasoningTokens: record.thinking,
      sessionId: record.sessionId,
      clientIp: null,
      error: null,
      operation: null,
      requestHeaders: '{}',
      requestQuery: null,
      responseHeaders: null,
      responsePartial: false,
      username: null,
    },
  };
}

function latestFirst(a: Record, b: Record) {
  return b.timestamp - a.timestamp || a.id.localeCompare(b.id);
}

function metrics(pricingEnabled = false): UsageOverviewMetrics {
  return {
    requests: 0,
    attempts: 0,
    failedRequests: 0,
    retriedRequests: 0,
    incompleteRequests: 0,
    inputTokens: 0,
    peakInputTokens: null,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheInputTokens: 0,
    cacheMeasuredAttempts: 0,
    reasoningTokens: 0,
    reasoningMeasuredAttempts: 0,
    ...(pricingEnabled && { estimatedCostUsd: 0, pricedAttempts: 0 }),
  };
}

function add(totals: UsageOverviewMetrics, record: Record, prices?: Map<string, UsagePrice>) {
  totals.requests++;
  totals.attempts++;
  totals.failedRequests += Number(record.status === 'error');
  totals.inputTokens += record.input;
  totals.peakInputTokens = Math.max(totals.peakInputTokens ?? 0, record.input);
  totals.outputTokens += record.output;
  totals.cacheReadTokens += record.cache;
  totals.cacheInputTokens += record.input;
  totals.cacheMeasuredAttempts++;
  if (record.thinking !== null) {
    totals.reasoningTokens += record.thinking;
    totals.reasoningMeasuredAttempts++;
  }
  const cost = nativeRecordCost(record, prices);
  if (cost !== null) {
    totals.estimatedCostUsd = (totals.estimatedCostUsd ?? 0) + cost;
    totals.pricedAttempts = (totals.pricedAttempts ?? 0) + 1;
  }
}

function grouped<K>(
  records: Record[],
  keyFor: (record: Record) => K,
  prices?: Map<string, UsagePrice>,
) {
  const byKey = new Map<K, UsageOverviewMetrics>();
  for (const record of records) {
    const key = keyFor(record);
    const totals = byKey.get(key) ?? metrics(prices !== undefined);
    add(totals, record, prices);
    byKey.set(key, totals);
  }
  return byKey;
}

function nativeUsagePrices(prices: UsagePrice[], asOf: number) {
  const resolved = resolveUsagePrices(prices, asOf);
  const byName = new Map<string, UsagePrice>();
  for (const price of resolved) {
    const name = getPublicModelDisplayName(price.model);
    if (name) {
      byName.set(name, price);
    }
  }
  for (const price of resolved) {
    byName.set(price.model, price);
  }
  return byName;
}

function nativeRecordCost(record: Record, prices?: Map<string, UsagePrice>) {
  if (!prices || !record.model) {
    return null;
  }
  const price = prices.get(record.model);
  if (!price) {
    return null;
  }
  const cachedRate = price.cachedPerMillion;
  if (
    cachedRate !== undefined &&
    cachedRate !== price.inputPerMillion &&
    record.cache > record.input
  ) {
    return null;
  }
  const inputTokens =
    cachedRate === undefined || cachedRate === price.inputPerMillion
      ? record.input
      : record.input - record.cache;
  const cachedTokens =
    cachedRate === undefined || cachedRate === price.inputPerMillion ? 0 : record.cache;
  return (
    (inputTokens * price.inputPerMillion +
      cachedTokens * (cachedRate ?? price.inputPerMillion) +
      record.output * price.outputPerMillion) /
    1_000_000
  );
}

export function localUsageOverview(
  snapshot: NativeTrafficSnapshot,
  input: UsageOverviewInput,
): UsageOverviewResult {
  const to = Math.min(input.to, snapshot.asOf);
  const from =
    input.allRetained && input.from === 0
      ? snapshot.records.reduce((earliest, record) => Math.min(earliest, record.timestamp), to)
      : input.from;
  const records = filter(snapshot, {
    from,
    to,
    usageAsOf: input.observedThrough,
    sessionId: input.sessionId,
    model: input.model,
    accountId: input.accountId,
    client: input.client,
    protocol: input.protocol,
    ...input.requestFilters,
  });
  const prices = input.prices === undefined ? undefined : nativeUsagePrices(input.prices, input.to);
  const totals = metrics(prices !== undefined);
  const days = Math.max(1, Math.ceil((to - from) / (40 * day)));
  const bucketMs = input.to - from <= 2 * day ? hour : days * day;
  const buckets: UsageOverviewResult['buckets'] = [];
  for (let timestamp = from; timestamp <= to; ) {
    buckets.push({ timestamp, ...metrics(prices !== undefined) });
    timestamp =
      bucketMs === hour ? timestamp + hour : addDays(startOfDay(timestamp), days).getTime();
  }
  const models = grouped(records, ({ model }) => model, prices);
  const clients = grouped(records, ({ storage }) => storage, prices);
  const sessions = grouped(records, ({ sessionId }) => sessionId, prices);
  const sort = input.sort;
  const rank = (groups: Map<string | null, UsageOverviewMetrics>, offset = 0) => {
    const rows = Array.from(groups, ([key, value]) => ({ key, ...value })).sort((a, b) => {
      const tokens = b.inputTokens + b.outputTokens - a.inputTokens - a.outputTokens;
      const calls = b.requests - a.requests;
      const name = (a.key ?? '').localeCompare(b.key ?? '');
      return sort === 'name' || sort === 'cost'
        ? name
        : sort === 'requests'
          ? calls || tokens || name
          : tokens || calls || name;
    });
    return {
      rows: rows.slice(offset, offset + USAGE_OVERVIEW_LIMIT),
      truncated: rows.length > offset + USAGE_OVERVIEW_LIMIT,
    };
  };
  const groupFor =
    input.seriesGroup === 'clients'
      ? (record: Record) => record.storage
      : (record: Record) => record.model;
  const groupKeys =
    input.seriesGroup === 'clients'
      ? rank(clients)
          .rows.slice(0, 6)
          .map(({ key }) => key)
      : rank(models)
          .rows.slice(0, 6)
          .map(({ key }) => key);
  const series =
    input.seriesGroup === 'models' || input.seriesGroup === 'clients'
      ? groupKeys.map((key) => ({
          key,
          points: buckets.map(({ timestamp }) => ({
            timestamp,
            requests: 0,
            inputTokens: 0,
            outputTokens: 0,
          })),
        }))
      : undefined;
  const activityStart = startOfDay(addDays(to, -30)).getTime();
  const activity = new Map<number, Map<number, number>>();
  const sorted = records.sort(latestFirst);
  let bucketIndex = buckets.length - 1;
  for (const record of sorted) {
    add(totals, record, prices);
    while (bucketIndex > 0 && buckets[bucketIndex].timestamp > record.timestamp) {
      bucketIndex--;
    }
    add(buckets[bucketIndex], record);
    const point = series?.[groupKeys.indexOf(groupFor(record))]?.points[bucketIndex];
    if (point) {
      point.requests++;
      point.inputTokens += record.input;
      point.outputTokens += record.output;
    }
    if (record.timestamp >= activityStart) {
      const date = startOfDay(record.timestamp).getTime();
      const hour = new Date(record.timestamp).getHours();
      const row = activity.get(date) ?? new Map();
      row.set(hour, (row.get(hour) ?? 0) + 1);
      activity.set(date, row);
    }
  }
  const needle = input.sessionSearch?.toLowerCase();
  const sessionGroups = needle
    ? new Map(
        [...sessions].filter(
          ([key]) =>
            key.includes(needle) || snapshot.sessionTitles?.[key]?.toLowerCase().includes(needle),
        ),
      )
    : sessions;
  const sessionRank = rank(sessionGroups, input.sessionOffset);
  const modelRank = rank(models);
  return {
    from,
    to,
    bucketMs,
    totals,
    buckets,
    series,
    accounts: { rows: [], truncated: false },
    models: {
      ...modelRank,
      rows: modelRank.rows.map((row) => ({
        ...row,
        contextWindow: row.key ? getDeclaredContextWindow(row.key) : undefined,
      })),
    },
    sessions: {
      ...sessionRank,
      rows: sessionRank.rows.map((row) => {
        const title = row.key && snapshot.sessionTitles?.[row.key];
        return title ? { ...row, title } : row;
      }),
    },
    ...(input.includeAnalytics && {
      analytics: {
        clients: rank(clients),
        protocols: { rows: [], truncated: false },
        speed: [],
        activity: [...activity]
          .sort(([a], [b]) => a - b)
          .flatMap(([day, hours]) =>
            [...hours].map(([hour, requests]) => ({ day, hour, requests })),
          ),
        capture: {
          requests: 0,
          requestBytes: 0,
          responseBytes: 0,
          requestBodies: 0,
          responseBodies: 0,
        },
        transport: { uploadBytes: 0, downloadBytes: 0, uploadSamples: 0, downloadSamples: 0 },
      },
    }),
    ...(input.includeSessionAttempts && {
      sessionAttempts: {
        rows: sorted
          .slice(0, USAGE_SESSION_ATTEMPTS_LIMIT)
          .reverse()
          .map((record) => ({
            requestId: record.id,
            attemptId: record.id,
            attemptIndex: 1,
            timestamp: record.timestamp,
            model: record.model,
            outcome: outcome(record),
            inputTokens: record.input,
            cachedTokens: record.cache,
            local: true as const,
          })),
        truncated: sorted.length > USAGE_SESSION_ATTEMPTS_LIMIT,
      },
    }),
  };
}

export function localTrafficActivity(
  snapshot: NativeTrafficSnapshot,
  filters: Filters,
): UsageActivityDay[] {
  const today = startOfDay(snapshot.asOf);
  const start = addDays(today, 1 - USAGE_ACTIVITY_WEEKS * 7);
  const byDate = grouped(
    filter(snapshot, { ...filters, from: Math.max(start.getTime(), filters.from ?? 0) }),
    (record) => startOfDay(record.timestamp).getTime(),
  );
  return Array.from({ length: USAGE_ACTIVITY_WEEKS * 7 }, (_, index) => {
    const date = addDays(start, index);
    const value = byDate.get(date.getTime());
    return {
      date: [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('-'),
      requests: value?.requests ?? 0,
      attempts: value?.attempts ?? 0,
      incompleteRequests: 0,
      observedTokens: value ? value.inputTokens + value.outputTokens : null,
      estimatedCostUsd: null,
      pricedAttempts: 0,
    };
  });
}

export function localTrafficFilterOptions({ records }: NativeTrafficSnapshot) {
  return {
    accountIds: [],
    modelFamilies: Array.from(
      new Set(
        records.flatMap(({ model }) => {
          const family = model && getQuotaModelFamilyId(model);
          return family ? [family] : [];
        }),
      ),
    ).sort(),
  };
}

export function localTrafficSessions(
  snapshot: NativeTrafficSnapshot,
  input: AuditSessionOptionsInput,
): AuditSessionOptionsResult {
  const limits =
    input.kind === 'selected'
      ? { sessionId: input.sessionId }
      : { from: input.from, to: input.to, usageAsOf: input.cursor?.through };
  const sessions = new Map<string, number>();
  const needle = input.kind === 'search' ? input.text?.toLowerCase() : undefined;
  for (const { sessionId, timestamp } of filter(snapshot, limits)) {
    if (
      needle &&
      !sessionId.includes(needle) &&
      !snapshot.sessionTitles?.[sessionId]?.toLowerCase().includes(needle)
    ) {
      continue;
    }
    sessions.set(sessionId, Math.max(sessions.get(sessionId) ?? 0, timestamp));
  }
  const cursor = input.kind === 'search' ? input.cursor : undefined;
  const rows = Array.from(sessions, ([sessionId, lastSeen]) => ({ sessionId, lastSeen }))
    .filter(
      ({ sessionId, lastSeen }) =>
        !cursor ||
        lastSeen < cursor.lastSeen ||
        (lastSeen === cursor.lastSeen && sessionId > cursor.sessionId),
    )
    .sort((a, b) => b.lastSeen - a.lastSeen || a.sessionId.localeCompare(b.sessionId))
    .slice(0, AUDIT_SESSION_OPTIONS_LIMIT + 1);
  const page = rows.slice(0, AUDIT_SESSION_OPTIONS_LIMIT);
  const last = page.at(-1);
  return {
    rows: page.map((row) => {
      const title = snapshot.sessionTitles?.[row.sessionId];
      return title ? { ...row, title } : row;
    }),
    ...(last &&
      rows.length > page.length && {
        next: { ...last, through: cursor?.through ?? snapshot.asOf },
      }),
  };
}
