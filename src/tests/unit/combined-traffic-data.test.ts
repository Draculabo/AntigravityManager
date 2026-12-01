import { expect, it } from 'vitest';
import {
  NativeTrafficSnapshotSchema,
  type NativeTrafficSnapshot,
} from '@/modules/workspace/session-activity/contracts';
import type { TrafficAuditSummary } from '@/modules/proxy-gateway/audit/traffic-audit.types';
import type {
  UsageOverviewMetrics,
  UsageOverviewResult,
} from '@/modules/proxy-gateway/audit/usage-overview.schema';
import {
  combinedTrafficList,
  combinedUsageOverview,
} from '@/modules/proxy-gateway/traffic-monitor/combined-traffic-data';
import {
  localTrafficSessions,
  localUsageOverview,
} from '@/modules/proxy-gateway/traffic-monitor/native-traffic-data';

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
    sessionTitles: {},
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

it('merges gateway and local attempts from an older snapshot without session titles', async () => {
  const localId = 'l'.repeat(64);
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const snapshot = NativeTrafficSnapshotSchema.parse({
    records: [
      {
        id: localId,
        sessionId,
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
  });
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
      sessionId,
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
  expect(result.totals.estimatedCostUsd).toBeCloseTo(0.000115, 10);
  expect(result.totals.pricedAttempts).toBe(1);
  expect(result.sessions.rows).toMatchObject([{ key: sessionId, local: true }]);
});

it('uses the native prompt title in usage tables and the request session filter', async () => {
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const title = 'Review the current release.';
  const snapshot = {
    asOf: 5_000,
    incomplete: false,
    records: [
      {
        id: 'a'.repeat(64),
        sessionId,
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
    sessionTitles: { [sessionId]: title },
  } satisfies NativeTrafficSnapshot;
  const range = { from: 0, to: 5_000, sessionSearch: 'CURRENT RELEASE' };

  expect(localUsageOverview(snapshot, range).sessions.rows).toMatchObject([
    { key: sessionId, title },
  ]);
  expect(
    (await combinedUsageOverview(snapshot, range, async () => emptyOverview())).sessions.rows,
  ).toMatchObject([{ key: sessionId, title, local: true }]);
  const option = { sessionId, lastSeen: 3_000, title };
  expect(localTrafficSessions(snapshot, { kind: 'search', text: 'current release' })).toEqual({
    rows: [option],
  });
  expect(localTrafficSessions(snapshot, { kind: 'selected', sessionId })).toEqual({
    rows: [option],
  });
});

it('prices native display names alongside gateway attempts in the combined overview', async () => {
  const from = Date.UTC(2026, 10, 23);
  const to = Date.UTC(2026, 10, 29);
  const models = [
    'Gemini 4 Neon (Low)',
    'Gemini 4 Hydrogen (High)',
    'Gemini 4 Argon (High)',
    'Gemini 3.8 Flash (Low)',
    'Claude Sonnet 5.5 (Low)',
    'Gemini 4 Neon (Preview)',
  ];
  const snapshot: NativeTrafficSnapshot = {
    asOf: to,
    incomplete: false,
    sessionTitles: {},
    records: models.map((model, index) => ({
      id: String(index).repeat(64),
      sessionId: 'saved-session',
      storage: 'cli',
      timestamp: from + index,
      model,
      input: 1_000_000,
      cache: 800_000,
      output: 100_000,
      thinking: 20_000,
      duration: null,
      status: 'success',
    })),
  };
  const result = await combinedUsageOverview(snapshot, { from, to, prices: [] }, async () => ({
    ...emptyOverview(),
    from,
    to,
    totals: {
      ...emptyMetrics(),
      requests: 1,
      attempts: 1,
      estimatedCostUsd: 0.00188925,
      pricedAttempts: 1,
    },
  }));

  expect(result.totals.attempts).toBe(7);
  expect(result.totals.pricedAttempts).toBe(6);
  expect(result.totals.estimatedCostUsd).toBeCloseTo(6.87688925, 8);
  expect(result.models.rows.find(({ key }) => key === 'Gemini 4 Neon (Preview)')).toMatchObject({
    key: 'Gemini 4 Neon (Preview)',
    pricedAttempts: 0,
  });
});
