import type { z } from 'zod';
import type { SessionActivityDetailSchema } from './contracts';

type SessionDetail = z.infer<typeof SessionActivityDetailSchema>;
type SubagentMetrics = NonNullable<SessionDetail['subagentMetrics']>[number];
type SubagentTotals = NonNullable<SessionDetail['subagentTotals']>;

export function summarizeSubagents(
  agents: readonly Pick<SubagentMetrics, 'statistics' | 'costUsd'>[],
): SubagentTotals | null {
  const summary = { count: 0, totalTokens: 0, requestCount: 0, toolCount: 0 };
  let input = 0;
  let cachedInput = 0;
  let costUsd: number | null = null;
  for (const { statistics, costUsd: agentCost } of agents) {
    if (!statistics) {
      continue;
    }
    summary.count += 1;
    summary.totalTokens += statistics.totalTokens;
    summary.requestCount += statistics.requestCount;
    summary.toolCount += statistics.toolCount;
    input += statistics.inputTokens ?? 0;
    cachedInput += statistics.cacheReadTokens ?? 0;
    if (agentCost !== null && agentCost !== undefined) {
      costUsd = (costUsd ?? 0) + agentCost;
    }
  }
  if (!summary.count) {
    return null;
  }
  const combinedInput = input + cachedInput;
  return {
    ...summary,
    cacheHitPercent: combinedInput
      ? Number(((cachedInput / combinedInput) * 100).toFixed(1))
      : null,
    costUsd: costUsd ?? (summary.requestCount ? null : 0),
  };
}
