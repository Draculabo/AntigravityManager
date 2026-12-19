import { describe, expect, it } from 'vitest';
import {
  parseRetryDelayMilliseconds,
  RateLimitReason,
  RateLimitTrackerService,
  shouldGraceRetry,
} from '../../server/gateway/shared/services/rate-limit-tracker.service';

describe('RateLimitTrackerService parity replay', () => {
  it('uses Retry-After header before body/default', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-1',
      status: 429,
      retryAfter: '30',
      body: JSON.stringify({
        error: {
          details: [{ reason: 'RATE_LIMIT_EXCEEDED' }],
          retry_after: 1,
        },
      }),
      model: 'gemini-2.5-pro',
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info).not.toBeNull();
    expect(info?.reason).toBe(RateLimitReason.RateLimitExceeded);
    expect(info?.retryAfterSec).toBe(30);
    expect(tracker.isRateLimited('acc-1', 'gemini-2.5-pro')).toBe(true);
    expect(tracker.isRateLimited('acc-1', 'gemini-2.5-flash')).toBe(false);
  });

  it('treats generic RESOURCE_EXHAUSTED as a short model-level rate limit', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-resource',
      status: 429,
      body: JSON.stringify({
        error: {
          code: 429,
          message: 'Resource has been exhausted (e.g. check quota).',
          status: 'RESOURCE_EXHAUSTED',
        },
      }),
      model: 'gemini-3.1-pro-high',
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info).toMatchObject({
      reason: RateLimitReason.RateLimitExceeded,
      retryAfterSec: 5,
      model: 'gemini-3.1-pro-high',
    });
    expect(tracker.isRateLimited('acc-resource', 'gemini-3.1-pro-high')).toBe(true);
    expect(tracker.isRateLimited('acc-resource', 'gemini-3.1-flash-lite')).toBe(false);
  });

  it('keeps explicit daily quota failures classified as quota exhausted', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-daily',
      status: 429,
      body: JSON.stringify({
        error: {
          message: 'Resource exhausted: daily quota limit reached; quota will reset tomorrow.',
          status: 'RESOURCE_EXHAUSTED',
        },
      }),
      model: 'gemini-3.1-pro-high',
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info?.reason).toBe(RateLimitReason.QuotaExhausted);
    expect(info?.retryAfterSec).toBe(60);
  });

  it('treats bare unstructured quota_exhausted without a delay as a short rate limit', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-bare-quota',
      status: 429,
      body: 'quota_exhausted',
      model: 'gemini-3.1-pro-high',
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info).toMatchObject({
      reason: RateLimitReason.RateLimitExceeded,
      retryAfterSec: 5,
    });
  });

  it('treats bare unstructured quota_exhausted with a delay as quota exhausted', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-delayed-quota',
      status: 429,
      body: 'quota_exhausted; retry after 42s',
      model: 'gemini-3.1-pro-high',
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info).toMatchObject({
      reason: RateLimitReason.QuotaExhausted,
      retryAfterSec: 42,
    });
  });

  it('clears only the successful model lockout', () => {
    const tracker = new RateLimitTrackerService();
    const commonError = {
      status: 429,
      body: 'Resource has been exhausted.',
      backoffSteps: [60, 300, 1800, 7200],
    };

    tracker.parseAndMarkFromError({
      ...commonError,
      accountId: 'acc-success',
      model: 'gemini-3.1-pro-high',
    });
    tracker.parseAndMarkFromError({
      ...commonError,
      accountId: 'acc-success',
      model: 'gemini-3.1-flash-lite',
    });

    tracker.markModelSuccess('acc-success', 'gemini-3.1-pro-high');

    expect(tracker.isRateLimited('acc-success', 'gemini-3.1-pro-high')).toBe(false);
    expect(tracker.isRateLimited('acc-success', 'gemini-3.1-flash-lite')).toBe(true);
  });

  it('clears only account quota evidence without releasing other models or transient limits', () => {
    const tracker = new RateLimitTrackerService();
    const reset = new Date(Date.now() + 60_000).toISOString();
    tracker.setLockoutUntilIso('a', reset, RateLimitReason.QuotaExhausted);
    tracker.setLockoutUntilIso('a', reset, RateLimitReason.QuotaExhausted, 'gemini-3-flash');
    tracker.setLockoutUntilIso('b', reset, RateLimitReason.RateLimitExceeded);
    expect(tracker.isRateLimited('a', 'claude-sonnet-4-6')).toBe(true);
    tracker.clearAccountQuotaLock('a');
    tracker.clearAccountQuotaLock('b');
    expect(tracker.isRateLimited('a', 'claude-sonnet-4-6')).toBe(false);
    expect(tracker.isRateLimited('a', 'gemini-3-flash')).toBe(true);
    expect(tracker.isRateLimited('b')).toBe(true);
  });

  it('clears recovered model aliases without clearing another model family', () => {
    const tracker = new RateLimitTrackerService();
    const resetTime = new Date(Date.now() + 60_000).toISOString();

    tracker.setLockoutUntilIso(
      'acc-recovered',
      resetTime,
      RateLimitReason.QuotaExhausted,
      'gemini-3.1-pro-high',
    );
    tracker.setLockoutUntilIso(
      'acc-recovered',
      resetTime,
      RateLimitReason.QuotaExhausted,
      'gemini-3.1-flash-lite',
    );

    expect(tracker.clearModelFamilies('acc-recovered', ['gemini-3.1-pro'])).toBe(1);
    expect(tracker.isRateLimited('acc-recovered', 'gemini-3.1-pro-high')).toBe(false);
    expect(tracker.isRateLimited('acc-recovered', 'gemini-3.1-flash-lite')).toBe(true);
  });

  it.each(['QUOTA_EXHAUSTED', 'INSUFFICIENT_G1_CREDITS_BALANCE'])(
    'uses model-level key for structured %s',
    (reason) => {
      const tracker = new RateLimitTrackerService();
      const info = tracker.parseAndMarkFromError({
        accountId: 'acc-2',
        status: 429,
        body: JSON.stringify({
          error: {
            details: [
              {
                reason,
                metadata: { quotaResetDelay: '42s' },
              },
            ],
          },
        }),
        model: 'gemini-2.5-flash',
        backoffSteps: [60, 300, 1800, 7200],
      });

      expect(info?.reason).toBe(RateLimitReason.QuotaExhausted);
      expect(tracker.isRateLimited('acc-2', 'gemini-2.5-flash')).toBe(true);
      expect(tracker.isRateLimited('acc-2', 'gemini-2.5-pro')).toBe(false);
    },
  );

  it('ignores malformed Google error details while retaining valid details', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-malformed-detail',
      status: 429,
      body: JSON.stringify({
        error: {
          details: [null, { reason: 'QUOTA_EXHAUSTED', metadata: { quotaResetDelay: '42s' } }],
        },
      }),
      model: 'gemini-2.5-flash',
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info).toMatchObject({
      reason: RateLimitReason.QuotaExhausted,
      retryAfterSec: 42,
      model: 'gemini-2.5-flash',
    });
  });

  it('retains a valid reason when a sibling retry detail has a structured value', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-structured-retry-detail',
      status: 503,
      body: JSON.stringify({
        error: {
          status: 'UNAVAILABLE',
          details: [
            {
              reason: 'MODEL_CAPACITY_EXHAUSTED',
              retryDelay: { seconds: 30 },
            },
          ],
        },
      }),
      model: 'gemini-3.1-pro-high',
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info).toMatchObject({
      reason: RateLimitReason.ModelCapacityExhausted,
      retryAfterSec: 30,
      model: 'gemini-3.1-pro-high',
    });
    expect(tracker.isRateLimited('acc-structured-retry-detail', 'gemini-3.1-pro-high')).toBe(true);
    expect(tracker.isRateLimited('acc-structured-retry-detail', 'gemini-3.1-flash-lite')).toBe(
      false,
    );
  });

  it('uses backoff steps when no header/body retry hint', () => {
    const tracker = new RateLimitTrackerService();
    const steps = [60, 300, 1800, 7200];

    const first = tracker.parseAndMarkFromError({
      accountId: 'acc-3',
      status: 429,
      body: JSON.stringify({
        error: { details: [{ reason: 'QUOTA_EXHAUSTED' }] },
      }),
      backoffSteps: steps,
    });
    const second = tracker.parseAndMarkFromError({
      accountId: 'acc-3',
      status: 429,
      body: JSON.stringify({
        error: { details: [{ reason: 'QUOTA_EXHAUSTED' }] },
      }),
      backoffSteps: steps,
    });

    expect(first?.retryAfterSec).toBe(60);
    expect(second?.retryAfterSec).toBe(300);
  });

  it('caps unqualified upstream hints but preserves an explicit quota reset', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-long-retry',
      status: 429,
      retryAfter: '3600',
      body: 'quota limit reached',
      model: 'gemini-3.1-pro-high',
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info?.retryAfterSec).toBe(300);
    expect(
      tracker.getRemainingWaitSeconds('acc-long-retry', 'gemini-3.1-pro-high'),
    ).toBeLessThanOrEqual(300);

    tracker.setLockoutUntilIso(
      'acc-precise-reset',
      new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      RateLimitReason.QuotaExhausted,
      'gemini-3.1-pro-high',
    );

    expect(
      tracker.getRemainingWaitSeconds('acc-precise-reset', 'gemini-3.1-pro-high'),
    ).toBeGreaterThan(300);
  });

  it('parses MODEL_CAPACITY_EXHAUSTED and RetryInfo.retryDelay from 503 payload', () => {
    const tracker = new RateLimitTrackerService();
    const info = tracker.parseAndMarkFromError({
      accountId: 'acc-4',
      status: 503,
      model: 'gemini-3.1-pro-high',
      body: JSON.stringify({
        error: {
          code: 503,
          message: 'No capacity available for model gemini-3.1-pro-high on the server',
          status: 'UNAVAILABLE',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              reason: 'MODEL_CAPACITY_EXHAUSTED',
              domain: 'cloudcode-pa.googleapis.com',
              metadata: { model: 'gemini-3.1-pro-high' },
            },
            {
              '@type': 'type.googleapis.com/google.rpc.RetryInfo',
              retryDelay: '30s',
            },
          ],
        },
      }),
      backoffSteps: [60, 300, 1800, 7200],
    });

    expect(info).not.toBeNull();
    expect(info?.reason).toBe(RateLimitReason.ModelCapacityExhausted);
    expect(info?.retryAfterSec).toBe(30);
    expect(tracker.isRateLimited('acc-4', 'gemini-3.1-pro-high')).toBe(true);
    expect(tracker.isRateLimited('acc-4', 'gemini-3.1-flash-lite')).toBe(false);
  });

  it('parses short retry hints for same-account grace retry', () => {
    const retryDelayMs = parseRetryDelayMilliseconds(
      JSON.stringify({
        error: {
          details: [
            {
              metadata: {
                quotaResetDelay: '200ms',
              },
            },
          ],
        },
      }),
    );

    expect(retryDelayMs).toBe(200);
    expect(shouldGraceRetry(retryDelayMs ?? 0)).toBe(true);
    expect(parseRetryDelayMilliseconds('retry after 1s')).toBe(1000);
    expect(shouldGraceRetry(parseRetryDelayMilliseconds('retry after 1s') ?? 0)).toBe(true);
    expect(shouldGraceRetry(5000)).toBe(true);
    expect(shouldGraceRetry(5001)).toBe(false);
    expect(
      parseRetryDelayMilliseconds(JSON.stringify({ note: 'maintenance continues for 72h' })),
    ).toBeNull();
    expect(
      parseRetryDelayMilliseconds(JSON.stringify({ maintenance: { seconds: 72 * 60 * 60 } })),
    ).toBeNull();
  });

  it('preserves explicit long QUOTA_EXHAUSTED deadlines independently of model type', () => {
    const tracker = new RateLimitTrackerService();
    const retryAfterSec = 210_293;
    const body = JSON.stringify({
      error: {
        details: [
          {
            reason: 'QUOTA_EXHAUSTED',
            metadata: { quotaResetDelay: `${retryAfterSec}s` },
          },
        ],
      },
    });

    const image = tracker.parseAndMarkFromError({
      accountId: 'acc-long-image',
      status: 429,
      body,
      model: 'gemini-3.1-pro-image',
      backoffSteps: [60, 300],
    });
    const text = tracker.parseAndMarkFromError({
      accountId: 'acc-long-text',
      status: 429,
      body,
      model: 'gemini-3.1-pro-high',
      backoffSteps: [60, 300],
    });
    const unknownImage = tracker.parseAndMarkFromError({
      accountId: 'acc-unknown-image',
      status: 429,
      body,
      model: 'gemini-experimental-image',
      backoffSteps: [60, 300],
    });

    expect(image).toMatchObject({
      retryAfterSec,
      preservesExplicitQuota: true,
    });
    expect(text).toMatchObject({
      retryAfterSec,
      preservesExplicitQuota: true,
    });
    expect(unknownImage).toMatchObject({
      retryAfterSec,
      preservesExplicitQuota: true,
    });
  });

  it('caps inferred image locks while preserving a precise exhausted-quota reset', () => {
    const tracker = new RateLimitTrackerService();
    const inferred = tracker.parseAndMarkFromError({
      accountId: 'acc-inferred-image',
      status: 429,
      body: 'daily quota limit reached; retry after 72h',
      model: 'gemini-3-flash-image',
      backoffSteps: [60, 300],
    });
    tracker.setLockoutUntilIso(
      'acc-precise-image',
      new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
      RateLimitReason.QuotaExhausted,
      'gemini-3-pro-image',
    );

    expect(inferred).toMatchObject({
      retryAfterSec: 300,
      preservesExplicitQuota: false,
    });
    expect(
      tracker.getRemainingWaitSeconds('acc-precise-image', 'gemini-3-pro-image'),
    ).toBeGreaterThan(300);
  });

  it('restores and protects qualified persisted long quota locks', () => {
    const tracker = new RateLimitTrackerService();
    const now = Date.now();
    const unavailableUntil = now + 210_293_000;

    expect(
      tracker.restorePersistedQuotaLimit({
        accountId: 'acc-restored',
        modelId: 'gemini-3.1-pro-image',
        reason: 'quota_exhausted',
        unavailableUntil,
        detectedAt: now,
        status: 429,
        message: 'QUOTA_EXHAUSTED; retry after 210293s',
      }),
    ).toBe(true);
    expect(
      tracker.restorePersistedQuotaLimit({
        accountId: 'acc-short',
        modelId: 'gemini-3.1-pro-image',
        reason: 'rate_limited',
        unavailableUntil,
        detectedAt: now,
        status: 429,
        message: 'retry after 210293s',
      }),
    ).toBe(false);

    expect(tracker.clearModelFamilies('acc-restored', ['gemini-pro-image'])).toBe(0);
    expect(tracker.getRemainingWaitSeconds('acc-restored', 'gemini-3.1-pro-image')).toBeGreaterThan(
      300,
    );
    expect(tracker.getRemainingWaitSeconds('acc-restored', 'gemini-3-pro-image')).toBeGreaterThan(
      300,
    );

    expect(
      tracker.restorePersistedQuotaLimit({
        accountId: 'acc-expiring',
        modelId: 'gemini-3-pro-image-preview',
        reason: 'quota_exhausted',
        unavailableUntil: now + 100_000,
        detectedAt: now - 400_000,
        status: 429,
        message: 'QUOTA_EXHAUSTED retry after 500s',
      }),
    ).toBe(true);
    expect(
      tracker.getRemainingWaitSeconds('acc-expiring', 'gemini-3-pro-image'),
    ).toBeLessThanOrEqual(100);
  });

  it('does not let server errors advance quota exhausted backoff', () => {
    const tracker = new RateLimitTrackerService();
    const backoffSteps = [60, 300, 1800, 7200];

    for (let i = 0; i < 3; i += 1) {
      const serverError = tracker.parseAndMarkFromError({
        accountId: 'acc-5',
        status: 503,
        body: 'Service Unavailable',
        backoffSteps,
      });

      expect(serverError?.reason).toBe(RateLimitReason.ServerError);
      expect(serverError?.retryAfterSec).toBe(8);
    }

    const quotaError = tracker.parseAndMarkFromError({
      accountId: 'acc-5',
      status: 429,
      body: JSON.stringify({
        error: {
          details: [{ reason: 'QUOTA_EXHAUSTED' }],
        },
      }),
      backoffSteps,
    });

    expect(quotaError?.reason).toBe(RateLimitReason.QuotaExhausted);
    expect(quotaError?.retryAfterSec).toBe(60);
  });
});
