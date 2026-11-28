import { expect, it } from 'vitest';
import type { NativeTrafficSnapshot } from '@/modules/workspace/session-activity/contracts';
import type { TrafficAuditSummary } from '@/modules/proxy-gateway/audit/traffic-audit.types';
import { combinedTrafficList } from '@/modules/proxy-gateway/traffic-monitor/combined-traffic-data';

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
