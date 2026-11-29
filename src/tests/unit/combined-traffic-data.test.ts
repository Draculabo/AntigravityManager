import { expect, it } from 'vitest';
import type { NativeTrafficSnapshot } from '@/modules/workspace/session-activity/contracts';
import type { TrafficAuditSummary } from '@/modules/proxy-gateway/audit/traffic-audit.types';
import type {
  UsageOverviewMetrics,
  UsageOverviewResult,
} from '@/modules/proxy-gateway/audit/usage-overview.schema';
import {
  combinedTrafficList,
  combinedUsageOverview,
} from '@/modules/proxy-gateway/traffic-monitor/combined-traffic-data';

function emptyMetrics(): UsageOverviewMetrics {
  return {
    requests: 0,
    attempts: 0,
    retriedRequests: 0,
    failedRequests: 0,
    incompleteRequests: 0,
    inputTokens: 0,
    peakInputTokens: null,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheInputTokens: 0,
    cacheMeasuredAttempts: 0,
    reasoningTokens: 0,
    reasoningMeasuredAttempts: 0,
  };
}

function emptyOverview(
  sessionAttempts?: UsageOverviewResult['sessionAttempts'],
): UsageOverviewResult {
  const metrics = emptyMetrics();
  return {
    from: 0,
    to: 5_000,
    bucketMs: 3_600_000,
    buckets: [{ timestamp: 0, ...metrics }],
    totals: metrics,
    accounts: { rows: [], truncated: false },
    models: { rows: [], truncated: false },
    sessions: { rows: [], truncated: false },
    ...(sessionAttempts && { sessionAttempts }),
  };
}

it('pages the requests in global time order and retains same-ID observations from both sources', async () => {
  const sameId = 'a'.repeat(64);
  const record: NativeTrafficSnapshot['records'][number] = {
    id: sameId,
    sessionId: '11111111-1111-4111-8111-111111111111',
    storage: 'cli',
    timestamp: 3_000,
    model: 'gemini-3-flash',
    input: 2000,
    output: 100,
    cache: 1500,
    thinking: null,
    duration: null,
    status: 'success',
  };
  const snapshot: NativeTrafficSnapshot = {
    records: [{ ...record, id: 'b'.repeat(64), timestamp: 5_000 }, record],
    incomplete: false,
    asOf: 7_000,
  };
  const gateway: TrafficAuditSummary = {
    id: sameId,
    timestamp: 4_000,
    attributedAccountId: null,
    completedAt: null,
    durationMs: null,
    hasImageOutput: null,
    hasTextOutput: null,
    inputTokens: 400,
    mappedModel: null,
    method: 'POST',
    model: record.model,
    outcome: 'completed',
    outputTokens: 50,
    physicalModel: record.model,
    physicalModelFamily: null,
    protocol: 'openai',
    recordKind: 'request',
    status: 200,
    trafficClass: 'model',
    url: '/v1/responses',
  };
  const rows = [
    { ...gateway, id: 'latest', timestamp: 6_000 },
    gateway,
    { ...gateway, id: 'oldest', timestamp: 2_000 },
  ];
  const result = await combinedTrafficList(
    snapshot,
    { offset: 2, limit: 2, trafficClass: 'model' },
    async ({ offset, limit }) => ({
      items: rows.slice(offset, offset + limit),
      total: rows.length,
    }),
  );
  expect({
    total: result.total,
    page: result.items.map(({ id, timestamp, localClient }) => ({ id, timestamp, localClient })),
  }).toEqual({
    total: 5,
    page: [
      { id: sameId, timestamp: 4_000, localClient: undefined },
      { id: sameId, timestamp: 3_000, localClient: 'cli' },
    ],
  });
});

it('merges gateway and local session attempts in chronological order', async () => {
  const localId = 'l'.repeat(64);
  const snapshot: NativeTrafficSnapshot = {
    records: [
      {
        id: localId,
        sessionId: 'saved-session',
        storage: 'cli',
        timestamp: 3_000,
        model: 'gemini-3-flash',
        input: 200,
        output: 20,
        cache: 100,
        thinking: null,
        duration: null,
        status: 'success',
      },
    ],
    incomplete: false,
    asOf: 5_000,
  };
  const gatewayAttempt = {
    requestId: 'gateway-request',
    attemptId: 'gateway-attempt',
    attemptIndex: 1,
    timestamp: 2_000,
    model: 'gemini-3-flash',
    outcome: 'completed' as const,
    inputTokens: 100,
    cachedTokens: null,
  };
  const result = await combinedUsageOverview(
    snapshot,
    {
      from: 0,
      to: 5_000,
      sessionId: 'saved-session',
      includeSessionAttempts: true,
      prices: [],
    },
    async () => emptyOverview({ rows: [gatewayAttempt], truncated: false }),
  );

  expect(result.sessionAttempts).toEqual({
    rows: [
      gatewayAttempt,
      {
        requestId: localId,
        attemptId: localId,
        attemptIndex: 1,
        timestamp: 3_000,
        model: 'gemini-3-flash',
        outcome: 'completed',
        inputTokens: 200,
        cachedTokens: 100,
        local: true,
      },
    ],
    truncated: false,
  });
  expect(result.totals.estimatedCostUsd).toBeCloseTo(0.000345, 10);
  expect(result.totals.pricedAttempts).toBe(1);
});
