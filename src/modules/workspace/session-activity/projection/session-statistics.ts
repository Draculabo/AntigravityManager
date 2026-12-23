import type { z } from 'zod';
import type { SessionActivityStatisticsSchema } from '../contracts';
import { sessionModelFamily } from '../session-model';
import type { GenerationRecord } from '../storage/conversation-database';
import { resolveRequestSpeed, type GenerationEvent } from './generation-requests';

export interface TokenUsage {
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
}

export function emptyUsage(): TokenUsage {
  return { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
}

export function totalTokens(usage: TokenUsage): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.outputTokens;
}

export function addUsage(sum: TokenUsage, next: TokenUsage): void {
  sum.inputTokens += next.inputTokens;
  sum.cacheReadTokens += next.cacheReadTokens;
  sum.outputTokens += next.outputTokens;
}

export function rate(output: number, milliseconds: number): number | null {
  return milliseconds > 0 ? Number(((output * 1000) / milliseconds).toFixed(1)) : null;
}

export function speedForTurn(rows: readonly GenerationRecord[]): number | null {
  let duration = 0;
  let tokens = 0;
  for (const row of rows) {
    const time = resolveRequestSpeed(row).tpsDurationMs;
    if (row.outputTokens > 0 && time !== null && time > 0) {
      duration += time;
      tokens += row.outputTokens;
    }
  }
  return rate(tokens, duration);
}

function groupPeak(group: readonly GenerationEvent[]): number | null {
  const timed = group.filter((row) => row.outputTokens > 0 && (row.tps ?? 0) > 0);
  const streamed = timed.filter(
    (row) => (row.streamingMs ?? 0) >= 3000 && row.outputTokens >= 100 && row.tpsMode !== 'whole',
  );
  const samples = streamed.length ? streamed : timed;
  const values = samples.map((row) => row.tps ?? 0).sort((a, b) => a - b);
  const max = values.at(-1) ?? null;
  if (values.length < 5) {
    return max;
  }
  const quantile = (fraction: number) => {
    const offset = (values.length - 1) * fraction;
    const lower = Math.floor(offset);
    return values[lower] + (values[Math.ceil(offset)] - values[lower]) * (offset - lower);
  };
  const quartile = quantile(0.75);
  const fence = Math.max(quartile + (quartile - quantile(0.25)) * 1.5, quartile * 1.25);
  return (
    samples.reduce<number | null>((peak, row) => {
      const speed = row.tps ?? 0;
      return speed <= fence || (row.wholeTps ?? 0) >= speed / 2
        ? Math.max(peak ?? speed, speed)
        : peak;
    }, null) ?? max
  );
}

export function projectStatistics(input: {
  records: readonly GenerationRecord[];
  requests: readonly GenerationEvent[];
  transcriptUsage: TokenUsage;
  pendingUsage: TokenUsage;
  turnCount: number;
  stepCount: number;
  toolCount: number;
  errorSteps: number;
  toolIntervals: [number, number][];
  transcriptTiming: { modelTimeMs: number; firstTokens: number[] };
}): z.output<typeof SessionActivityStatisticsSchema> {
  const { requests } = input;
  const recorded = emptyUsage();
  for (const request of requests) {
    addUsage(recorded, request);
  }
  const hasRecordedUsage = totalTokens(recorded) > 0;
  if (hasRecordedUsage) {
    addUsage(recorded, input.pendingUsage);
  }
  const usage = hasRecordedUsage ? recorded : input.transcriptUsage;

  let output = 0;
  let timing = 0;
  const groups = new Map<string, GenerationEvent[]>();
  for (const request of requests) {
    if (request.tps !== null && request.outputTokens > 0) {
      output += request.outputTokens;
      timing += (request.tpsDurationMs || request.durationMs) ?? 0;
    }
    const key = sessionModelFamily(request.model);
    const group = groups.get(key) ?? [];
    group.push(request);
    groups.set(key, group);
  }
  let peakTps: number | null = null;
  for (const group of groups.values()) {
    const peak = groupPeak(group);
    if (peak !== null) {
      peakTps = Math.max(peakTps ?? peak, peak);
    }
  }

  const complete = input.records.filter(
    (row) => row.outputTokens > 0 && (row.streamingMs ?? 0) > 0 && row.ttftMs !== null,
  );
  const firstTokens = complete.length
    ? complete.map((row) => row.ttftMs ?? 0)
    : input.transcriptTiming.firstTokens;
  const modelTimeMs = complete.length
    ? complete.reduce((time, row) => time + (row.ttftMs ?? 0) + (row.streamingMs ?? 0), 0)
    : input.transcriptTiming.modelTimeMs;
  const intervals = input.toolIntervals.toSorted(([a], [b]) => a - b);
  let coveredUntil = -Infinity;
  let toolTimeMs = 0;
  for (const [start, end] of intervals) {
    toolTimeMs += Math.max(0, end - Math.max(start, coveredUntil));
    coveredUntil = Math.max(coveredUntil, end);
  }

  const inputWithCache = usage.inputTokens + usage.cacheReadTokens;
  return {
    ...usage,
    usageSource: hasRecordedUsage
      ? totalTokens(input.pendingUsage)
        ? 'mixed'
        : 'sqlite'
      : totalTokens(usage)
        ? 'transcript'
        : null,
    turnCount: input.turnCount,
    stepCount: input.stepCount,
    requestCount: requests.length,
    toolCount: input.toolCount,
    totalTokens: totalTokens(usage),
    modelTimeMs: modelTimeMs || null,
    toolTimeMs: intervals.length ? toolTimeMs : null,
    avgTtftMs: firstTokens.length
      ? Math.round(firstTokens.reduce((sum, time) => sum + time, 0) / firstTokens.length)
      : null,
    errorCount: input.errorSteps + requests.filter((request) => Boolean(request.error)).length,
    thinkingTokens: requests.reduce((sum, request) => sum + request.thinkingTokens, 0),
    cacheHitPercent: inputWithCache
      ? Number(((usage.cacheReadTokens / inputWithCache) * 100).toFixed(1))
      : null,
    tps: rate(output, timing),
    peakTps,
    latestTps: requests.findLast((request) => request.tps !== null)?.tps ?? null,
  };
}
