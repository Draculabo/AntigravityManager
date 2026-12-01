import type { FastifyReply, FastifyRequest } from 'fastify';

import {
  getProxyResponseTimingContext,
  type ProxyResponseTimingState,
} from '@/modules/proxy-gateway/audit/traffic-audit-context';

function elapsedSince(startedAt: number): number {
  return Math.max(0, performance.now() - startedAt);
}

export function markProxyCleanComplete(): void {
  const timing = getProxyResponseTimingContext()?.proxyTiming;
  if (timing && timing.cleanMs === null) {
    timing.cleanMs = elapsedSince(timing.startedAt);
  }
}

export function markProxyNormalizationStarted(): void {
  const timing = getProxyResponseTimingContext()?.proxyTiming;
  if (timing) {
    timing.normalizationStartedAt = performance.now();
    timing.normMs = null;
  }
}

export function markProxyNormalizationComplete(): void {
  const timing = getProxyResponseTimingContext()?.proxyTiming;
  if (timing?.normalizationStartedAt !== null && timing?.normalizationStartedAt !== undefined) {
    timing.normMs = elapsedSince(timing.normalizationStartedAt);
    timing.normalizationStartedAt = null;
  }
}

export function recordProxyThinkingFill(startedAt: number): void {
  const timing = getProxyResponseTimingContext()?.proxyTiming;
  if (timing) {
    timing.thinkingMs = elapsedSince(startedAt);
  }
}

export function markProxyUpstreamStarted(): void {
  const timing = getProxyResponseTimingContext()?.proxyTiming;
  if (timing) {
    timing.upstreamStartedAt = performance.now();
    timing.ttftMs = null;
  }
}

export function markProxyUpstreamFirstByte(
  timing = getProxyResponseTimingContext()?.proxyTiming,
): void {
  if (timing?.upstreamStartedAt !== null && timing?.upstreamStartedAt !== undefined) {
    timing.ttftMs ??= elapsedSince(timing.upstreamStartedAt);
  }
}

export function buildProxyResponseTimingHeaders(request?: FastifyRequest): Record<string, string> {
  const context = getProxyResponseTimingContext(request);
  const headers: Record<string, string> = {};

  if (context?.currentAccountId) {
    headers['x-antigravity-account-id'] = context.currentAccountId;
  }
  if (context?.currentAccountEmail) {
    headers['x-antigravity-account-email'] = context.currentAccountEmail;
    if (context.proxyModelRoute) {
      headers['x-account-email'] = context.currentAccountEmail;
    }
  }
  if (context?.proxyModelRoute) {
    headers['x-mapped-model'] = context.proxyModelRoute.mappedModel;
    headers['x-upstream-model'] = context.proxyModelRoute.upstreamModel;
  }

  if (
    context?.attemptSequence !== undefined &&
    context.attemptSequence > 1 &&
    (context.failedAttemptCount ?? 0) > 0
  ) {
    headers['x-antigravity-attempts'] = String(context.attemptSequence);
    headers['x-antigravity-fallback'] = 'true';
  }

  if (!context?.proxyTiming || !context.clientSessionId) {
    return headers;
  }
  const timing = context.proxyTiming;
  const measured: Record<string, string> = {};
  for (const [name, value] of [
    ['X-Timing-Clean-Ms', timing.cleanMs],
    ['X-Timing-Norm-Ms', timing.normMs],
    ['X-Timing-Thinking-Ms', timing.thinkingMs],
    ['X-Timing-Ttft-Ms', timing.ttftMs],
  ] as const) {
    if (value !== null) {
      measured[name] = Math.max(0, value).toFixed(3);
    }
  }
  return {
    ...headers,
    'X-Session-Id': context.clientSessionId,
    'X-Antigravity-Session-Id': context.clientSessionId,
    'X-Timing-Version': '2',
    ...measured,
  };
}

export function setProxyResponseTimingHeaders(reply: FastifyReply, request?: FastifyRequest): void {
  for (const [name, value] of Object.entries(buildProxyResponseTimingHeaders(request))) {
    reply.header(name, value);
  }
}

export function getCurrentProxyTimingState(): ProxyResponseTimingState | undefined {
  return getProxyResponseTimingContext()?.proxyTiming;
}
