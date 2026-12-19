import { HttpException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProxyRetryService } from '@/server/gateway/shared/services/proxy-retry.service';
import { UpstreamRequestError } from '@/server/gateway/common/exceptions/upstream-request.exception';
import { proxyModelAvailabilityStore } from '@/server/gateway/shared/services/model-availability.service';
import type { CloudAccount } from '@/modules/cloud-account/types';
import { ProxyAccountUnavailableError } from '@/server/gateway/common/exceptions/proxy-account-unavailable.exception';
import { UpstreamProxyConfigurationError } from '@/modules/config/upstream-proxy.schema';
import {
  isLocalAcceptanceStopped,
  LOCAL_ACCEPTANCE_ACCOUNT_ID_ENV,
  LOCAL_ACCEPTANCE_CA_CERT_PATH_ENV,
  LOCAL_ACCEPTANCE_MODE_ENV,
  LOCAL_ACCEPTANCE_PROXY_URL_ENV,
} from '@/server/gateway/common/local-acceptance-guard';

function createToken(id: string): CloudAccount {
  return {
    id,
    provider: 'google',
    email: `${id}@example.com`,
    token: {
      access_token: `access-${id}`,
      refresh_token: `refresh-${id}`,
      token_type: 'Bearer',
      expires_in: 3600,
      expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
    },
    created_at: 1,
    last_used: 1,
  };
}

function createPolicy() {
  const accountLeaseService = {
    hasSessionBinding: vi.fn(() => false),
    isLeaseCurrent: vi.fn(() => true),
    isLeaseEligible: vi.fn(() => true),
    acceptLeaseCompletion: vi.fn(() => true),
    rejectSession: vi.fn(),
    getRetryAccountPoolSize: vi.fn().mockResolvedValue(1),
    getOrdinaryRetryWaitMs: vi.fn().mockReturnValue(0),
    getNextToken: vi.fn(),
    getEligibleRetryAccountCount: vi.fn().mockReturnValue(0),
    getNextImageToken: vi.fn(),
    recordParityError: vi.fn(),
    markAsForbidden: vi.fn(),
    markAsRateLimited: vi.fn(),
    markFromUpstreamError: vi.fn().mockResolvedValue(undefined),
    getRemainingRateLimitWait: vi.fn().mockReturnValue(30),
    getMinimumRateLimitWaitForPool: vi.fn().mockReturnValue(undefined),
    markModelSuccess: vi.fn(),
    markValidationRequired: vi.fn().mockResolvedValue(undefined),
    markServiceDisabled: vi.fn().mockResolvedValue(undefined),
    markImageRateLimitFast: vi.fn().mockReturnValue(false),
    reconcileImageRateLimit: vi.fn().mockResolvedValue(undefined),
  };
  const logger = {
    log: vi.fn(),
    warn: vi.fn(),
  };
  const policy = new ProxyRetryService(accountLeaseService, logger, proxyModelAvailabilityStore);

  return {
    logger,
    policy,
    accountLeaseService,
  };
}

describe('text generation admission', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
  function pool() {
    const { policy, accountLeaseService } = createPolicy();
    const accounts = [createToken('a'), createToken('b')];
    accountLeaseService.getNextToken.mockImplementation(
      async ({ excludeAccountIds, targetAccountId }) =>
        accounts.find(
          (t) =>
            (!targetAccountId || targetAccountId === t.id) && !excludeAccountIds.includes(t.id),
        ) ?? null,
    );
    const select = async (
      model = 'flash',
      target?: string,
      signal?: AbortSignal,
      sessionKey?: string,
    ) => {
      const state = policy.createTokenRetryState(120000);
      state.textGeneration = true;
      const token = await policy.selectRetryToken(
        state,
        model,
        sessionKey,
        false,
        signal,
        undefined,
        target,
      );
      return { id: token?.id, permit: state.textPermit };
    };
    return { select, accountLeaseService };
  }

  it('preserves a committed session while the bound account is busy', async () => {
    vi.stubEnv('ABV_TEXT_PER_ACCOUNT_CONCURRENCY', '1');
    const { select, accountLeaseService } = pool();
    const controller = new AbortController();
    await select('flash', undefined, controller.signal);
    accountLeaseService.hasSessionBinding.mockReturnValue(true);
    const resume = () => select('flash', undefined, undefined, 'conversation');
    await expect(resume()).rejects.toMatchObject({ status: 429 });
    expect(accountLeaseService.hasSessionBinding).toHaveBeenCalledWith('conversation', 'a');
    controller.abort();
    expect((await resume()).id).toBe('a');
  });

  it('keeps a bound request on its account and skips busy accounts for ordinary sends', async () => {
    vi.stubEnv('ABV_TEXT_PER_ACCOUNT_CONCURRENCY', '1');
    const { select } = pool();
    const first = await select();
    expect(first.id).toBe('a');
    await expect(select('flash', 'a')).rejects.toMatchObject({ status: 429, retryAfterSeconds: 1 });
    const second = await select('pro');
    expect(second.id).toBe('b');
    await expect(select()).rejects.toMatchObject({ status: 429 });
    first.permit?.release();
    first.permit?.release();
    expect((await select()).id).toBe('a');
  });

  it('rolls back unused reservations and counts retries across the sliding window', async () => {
    vi.useFakeTimers();
    vi.stubEnv('ABV_TEXT_PER_ACCOUNT_RPM', '3');
    vi.stubEnv('ABV_TEXT_PER_ACCOUNT_MODEL_RPM', '2');
    const { select } = pool();
    (await select('flash', 'a')).permit?.release();
    const first = await select('flash', 'a');
    first.permit?.dispatch();
    await vi.advanceTimersByTimeAsync(1000);
    first.permit?.dispatch();
    expect(() => first.permit?.dispatch()).toThrow(ProxyAccountUnavailableError);
    first.permit?.release();
    await expect(select('models/FLASH', 'a')).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 59,
    });
    const other = await select('pro', 'a');
    other.permit?.dispatch();
    other.permit?.release();
    await expect(select('third', 'a')).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 59,
    });
    await vi.advanceTimersByTimeAsync(59000);
    expect((await select('flash', 'a')).id).toBe('a');
  });

  it('wakes on release, cancels waiters and bounds saturation waits', async () => {
    vi.useFakeTimers();
    vi.stubEnv('ABV_TEXT_PER_ACCOUNT_CONCURRENCY', '1');
    vi.stubEnv('ABV_TEXT_SATURATION_WAIT_SECONDS', '2');
    const { select } = pool();
    const first = await select('pro', 'a');
    const controller = new AbortController();
    const cancelled = expect(select('pro', 'a', controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    const waiting = select('pro', 'a');
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await cancelled;
    first.permit?.release();
    expect((await waiting).id).toBe('a');
    const denied = expect(select('pro', 'a')).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(2000);
    await denied;
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('ProxyRetryService', () => {
  it('releases a late image permit after the request has already aborted', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const controller = new AbortController();
    const permit = { release: vi.fn() };
    const token = createToken('late-image');
    let resolve: (value: { token: CloudAccount; permit: typeof permit }) => void = () => undefined;
    accountLeaseService.getNextImageToken.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const state = policy.createTokenRetryState();
    const selection = policy.selectRetryToken(
      state,
      'gemini-3-pro-image',
      undefined,
      true,
      controller.signal,
    );
    const assertion = expect(selection).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    resolve({ token, permit });
    await assertion;
    expect(permit.release).toHaveBeenCalledOnce();
    expect(state.imagePermit).toBeNull();
    expect(state.attemptedAccountIds).toEqual(new Set());
  });

  it('stops local acceptance retries and account selection after the first upstream 429', async () => {
    vi.stubEnv(LOCAL_ACCEPTANCE_MODE_ENV, '1');
    vi.stubEnv(LOCAL_ACCEPTANCE_ACCOUNT_ID_ENV, '11111111-1111-4111-8111-111111111111');
    vi.stubEnv(LOCAL_ACCEPTANCE_PROXY_URL_ENV, 'http://127.0.0.1:9091');
    vi.stubEnv(LOCAL_ACCEPTANCE_CA_CERT_PATH_ENV, process.execPath);
    vi.stubEnv('NODE_EXTRA_CA_CERTS', process.execPath);
    const { policy, accountLeaseService } = createPolicy();
    const state = policy.createTokenRetryState();
    const failure = new UpstreamRequestError({ status: 429, message: 'controlled rate limit' });

    try {
      policy.recordFailure(state, failure);

      expect(state.abortRetry).toBe(true);
      expect(state.fatalError).toBe(failure);
      expect(isLocalAcceptanceStopped()).toBe(true);
      expect(accountLeaseService.markFromUpstreamError).not.toHaveBeenCalled();
      await expect(policy.selectRetryToken(state, 'gemini-3-flash')).resolves.toBeNull();
      expect(accountLeaseService.getNextToken).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('releases an admitted image permit immediately on abort even after transport handoff', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const controller = new AbortController();
    const permit = { release: vi.fn() };
    accountLeaseService.getNextImageToken.mockResolvedValue({
      token: createToken('image-a'),
      permit,
    });
    const state = policy.createTokenRetryState();
    await policy.selectRetryToken(state, 'gemini-3-pro-image', undefined, true, controller.signal);
    const handedOff = policy.takeImagePermit(state);
    controller.abort();
    expect(permit.release).toHaveBeenCalledOnce();
    handedOff?.release();
    expect(permit.release).toHaveBeenCalledOnce();
  });
  it.each([false, true])(
    'keeps account targeting separate from effort for image=%s',
    async (image) => {
      const { policy, accountLeaseService } = createPolicy();
      const state = policy.createTokenRetryState();
      const token = createToken('target-account');
      const controller = new AbortController();
      accountLeaseService.getNextToken.mockResolvedValue(token);
      accountLeaseService.getNextImageToken.mockResolvedValue({
        token,
        permit: { release: vi.fn() },
      });
      const model = image ? 'gemini-3.1-flash-image' : 'gemini-3-flash';
      expect(
        await policy.selectRetryToken(
          state,
          model,
          'target-session',
          image,
          controller.signal,
          'high',
          token.id,
        ),
      ).toBe(token);
      const select = image
        ? accountLeaseService.getNextImageToken
        : accountLeaseService.getNextToken;
      expect(select).toHaveBeenCalledExactlyOnceWith({
        sessionKey: 'target-session',
        excludeAccountIds: [],
        model,
        effort: 'high',
        physicalTarget: false,
        targetAccountId: token.id,
        signal: controller.signal,
      });
      policy.releaseImagePermit(state);
    },
  );

  it.each([400, 401, 403, 404, 429, 500, 503])(
    'abandons observed account affinity only for an account-affecting HTTP failure: %i',
    async (status) => {
      const { policy, accountLeaseService } = createPolicy();
      const state = policy.createTokenRetryState();
      const token = createToken('affinity-classification');
      accountLeaseService.getNextToken.mockResolvedValue(token);
      await policy.selectRetryToken(state, 'gemini-3-flash');
      policy.recordFailure(
        state,
        new UpstreamRequestError({ status, message: 'controlled upstream failure' }),
      );
      expect(accountLeaseService.rejectSession.mock.calls.map(([account]) => account.id)).toEqual(
        [401, 403, 429, 500, 503].includes(status) ? [token.id] : [],
      );
    },
  );

  it('abandons transport-failed affinity while retaining the exact diagnostic', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const state = policy.createTokenRetryState();
    const token = createToken('affinity-transport');
    accountLeaseService.getNextToken.mockResolvedValue(token);
    await policy.selectRetryToken(state, 'gemini-3-flash');
    const failure = new Error('socket hang up');
    policy.recordFailure(state, failure);
    expect(accountLeaseService.rejectSession).toHaveBeenCalledExactlyOnceWith(token);
    expect(policy.resolveTerminalError(state, failure)).toBe(failure);
  });
  it.each([
    [0, 3],
    [1, 3],
    [2, 4],
    [3, 6],
    [6, 12],
    [20, 12],
  ])(
    'sets the ordinary ceiling from a %i-account snapshot to %i attempts',
    async (poolSize, expected) => {
      const { policy, accountLeaseService } = createPolicy();
      accountLeaseService.getRetryAccountPoolSize.mockResolvedValue(poolSize);
      expect(await policy.getMaxRetryAttempts('gemini-3-flash')).toBe(expected);
      expect(accountLeaseService.getRetryAccountPoolSize).toHaveBeenCalledWith(
        'gemini-3-flash',
        undefined,
        undefined,
      );
    },
  );

  it('keeps image budgets independent of ordinary pool expansion', async () => {
    const { policy, accountLeaseService } = createPolicy();
    expect(await policy.getMaxRetryAttempts('gemini-3.1-flash-image')).toBe(3);
    expect(await policy.getMaxRetryAttempts('gemini-3-flash', true)).toBe(3);
    expect(accountLeaseService.getRetryAccountPoolSize).not.toHaveBeenCalled();
  });

  it('classifies retryable upstream failures consistently', () => {
    const { policy } = createPolicy();

    expect(policy.classifyUpstreamFailure('403 permission_denied')).toEqual({
      retry: true,
      markAsForbidden: true,
      markAsRateLimited: false,
    });
    expect(policy.classifyUpstreamFailure('429 quota exceeded')).toEqual({
      retry: true,
      markAsForbidden: false,
      markAsRateLimited: true,
    });
    expect(policy.classifyUpstreamFailure('socket hang up')).toEqual({
      retry: true,
      markAsForbidden: false,
      markAsRateLimited: false,
    });
    expect(policy.classifyUpstreamFailure('bad user request')).toEqual({
      retry: false,
      markAsForbidden: false,
      markAsRateLimited: false,
    });
  });

  it('selects retry tokens while excluding already attempted accounts', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const retryState = policy.createTokenRetryState();

    accountLeaseService.getNextToken.mockResolvedValueOnce(createToken('acc-1'));
    accountLeaseService.getNextToken.mockResolvedValueOnce(createToken('acc-2'));

    await expect(
      policy.selectRetryToken(retryState, 'gemini-3-flash', 'session-1'),
    ).resolves.toEqual(expect.objectContaining({ id: 'acc-1' }));
    await expect(
      policy.selectRetryToken(retryState, 'gemini-3-flash', 'session-1'),
    ).resolves.toEqual(expect.objectContaining({ id: 'acc-2' }));

    expect(accountLeaseService.getNextToken).toHaveBeenNthCalledWith(1, {
      sessionKey: 'session-1',
      excludeAccountIds: [],
      model: 'gemini-3-flash',
      effort: undefined,
      physicalTarget: false,
      signal: undefined,
      selectionDeadlineMs: expect.any(Number),
    });
    expect(accountLeaseService.getNextToken).toHaveBeenNthCalledWith(2, {
      sessionKey: 'session-1',
      excludeAccountIds: ['acc-1'],
      model: 'gemini-3-flash',
      effort: undefined,
      physicalTarget: false,
      allowSelectionWait: false,
      signal: undefined,
      selectionDeadlineMs: accountLeaseService.getNextToken.mock.calls[0][0].selectionDeadlineMs,
    });
  });

  it('reports an initially unavailable account pool as 503 with its shortest wait', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const retryState = policy.createTokenRetryState();
    accountLeaseService.getNextToken.mockResolvedValue(null);
    accountLeaseService.getMinimumRateLimitWaitForPool.mockReturnValue(17);

    await expect(policy.selectRetryToken(retryState, 'gemini-3-flash')).rejects.toMatchObject({
      retryAfterSeconds: 17,
    });

    try {
      await policy.selectRetryToken(policy.createTokenRetryState(), 'gemini-3-flash');
    } catch (error) {
      expect(error).toBeInstanceOf(ProxyAccountUnavailableError);
      expect((error as ProxyAccountUnavailableError).getStatus()).toBe(503);
    }
  });

  it('preserves the shortest wait when the image account pool is unavailable', async () => {
    const { policy, accountLeaseService } = createPolicy();
    accountLeaseService.getNextImageToken.mockRejectedValue(
      new HttpException('No available image accounts', 503),
    );
    accountLeaseService.getMinimumRateLimitWaitForPool.mockReturnValue(11);

    await expect(
      policy.selectRetryToken(
        policy.createTokenRetryState(),
        'gemini-3.1-flash-image',
        undefined,
        true,
      ),
    ).rejects.toMatchObject({
      retryAfterSeconds: 11,
    });
  });

  it('keeps one image permit across grace and releases it before reconciliation on rotation', async () => {
    vi.useFakeTimers();
    try {
      const { policy, accountLeaseService } = createPolicy();
      const retryState = policy.createTokenRetryState();
      const token = createToken('acc-1');
      const order: string[] = [];
      const permit = { release: vi.fn(() => order.push('release')) };
      accountLeaseService.getNextImageToken.mockResolvedValue({ token, permit });
      accountLeaseService.markImageRateLimitFast
        .mockImplementationOnce(() => {
          order.push('fast');
          return false;
        })
        .mockImplementationOnce(() => {
          order.push('fast');
          return true;
        });
      accountLeaseService.reconcileImageRateLimit.mockImplementation(async () => {
        order.push('reconcile');
      });

      await expect(
        policy.selectRetryToken(retryState, 'gemini-3.1-flash-image', 'session-1', true),
      ).resolves.toBe(token);

      const shortLimit = new UpstreamRequestError({
        message: 'rate limited',
        status: 429,
        body: JSON.stringify({ error: { details: [{ retryDelay: '1ms' }] } }),
      });
      const grace = policy.prepareScheduledImageRetry(
        retryState,
        token,
        'gemini-3.1-flash-image',
        shortLimit,
        'image',
      );
      await vi.runAllTimersAsync();
      await expect(grace).resolves.toBe(true);
      expect(permit.release).not.toHaveBeenCalled();

      await expect(
        policy.selectRetryToken(retryState, 'gemini-3.1-flash-image', 'session-1', true),
      ).resolves.toBe(token);
      const hardLimit = new UpstreamRequestError({
        message: 'quota exhausted',
        status: 429,
        body: 'QUOTA_EXHAUSTED',
      });
      await expect(
        policy.prepareScheduledImageRetry(
          retryState,
          token,
          'gemini-3.1-flash-image',
          hardLimit,
          'image',
        ),
      ).resolves.toBe(false);

      expect(order).toEqual(['fast', 'fast', 'release', 'reconcile']);
      expect(permit.release).toHaveBeenCalledTimes(1);
      expect(accountLeaseService.recordParityError).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases an image permit when the request is aborted during grace wait', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const retryState = policy.createTokenRetryState();
    const token = createToken('acc-abort');
    const permit = { release: vi.fn() };
    accountLeaseService.getNextImageToken.mockResolvedValue({ token, permit });
    await policy.selectRetryToken(retryState, 'gemini-3.1-flash-image', undefined, true);
    const error = new UpstreamRequestError({
      message: 'rate limited',
      status: 429,
      body: JSON.stringify({ error: { details: [{ retryDelay: '1s' }] } }),
    });
    const controller = new AbortController();
    const retry = policy.prepareScheduledImageRetry(
      retryState,
      token,
      'gemini-3.1-flash-image',
      error,
      'image',
      true,
      controller.signal,
    );
    controller.abort();

    await expect(retry).rejects.toMatchObject({ name: 'AbortError' });
    expect(permit.release).toHaveBeenCalledTimes(1);
  });

  it('releases an image permit when slow rate-limit reconciliation fails', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const retryState = policy.createTokenRetryState();
    const token = createToken('acc-reconcile-error');
    const permit = { release: vi.fn() };
    accountLeaseService.getNextImageToken.mockResolvedValue({ token, permit });
    accountLeaseService.markImageRateLimitFast.mockReturnValue(true);
    accountLeaseService.reconcileImageRateLimit.mockRejectedValue(new Error('refresh failed'));
    await policy.selectRetryToken(retryState, 'gemini-3.1-flash-image', undefined, true);

    await expect(
      policy.prepareScheduledImageRetry(
        retryState,
        token,
        'gemini-3.1-flash-image',
        new UpstreamRequestError({
          message: 'quota exhausted',
          status: 429,
          body: 'QUOTA_EXHAUSTED',
        }),
        'image',
      ),
    ).rejects.toThrow('refresh failed');
    expect(permit.release).toHaveBeenCalledTimes(1);
  });

  it('fast-marks OpenAI image 500/503/529 failures before releasing their permits', async () => {
    for (const status of [500, 503, 529]) {
      const { policy, accountLeaseService } = createPolicy();
      const retryState = policy.createTokenRetryState();
      const token = createToken(`acc-${status}`);
      const order: string[] = [];
      const permit = { release: vi.fn(() => order.push('release')) };
      accountLeaseService.getNextImageToken.mockResolvedValue({ token, permit });
      accountLeaseService.markImageRateLimitFast.mockImplementation(() => {
        order.push('fast');
        return false;
      });
      await policy.selectRetryToken(retryState, 'gemini-3.1-flash-image', undefined, true);

      await expect(
        policy.prepareScheduledImageRetry(
          retryState,
          token,
          'gemini-3.1-flash-image',
          new UpstreamRequestError({ message: 'server busy', status }),
          'image',
          true,
          undefined,
          'openai',
        ),
      ).resolves.toBe(false);

      expect(order).toEqual(['fast', 'release']);
      expect(accountLeaseService.markFromUpstreamError).not.toHaveBeenCalled();
      expect(accountLeaseService.reconcileImageRateLimit).not.toHaveBeenCalled();
    }
  });

  it('reuses each account once without consuming the account-rotation budget', async () => {
    vi.useFakeTimers();
    try {
      const { policy, accountLeaseService } = createPolicy();
      const retryState = policy.createTokenRetryState();
      const first = createToken('acc-1');
      const second = createToken('acc-2');
      accountLeaseService.getNextToken.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
      const short429 = new UpstreamRequestError({
        message: 'rate limited',
        status: 429,
        body: JSON.stringify({ error: { details: [{ retryDelay: '1ms' }] } }),
      });

      const sequence: string[] = [];
      sequence.push((await policy.selectRetryToken(retryState, 'gemini-3-pro-image'))?.id ?? '');
      const firstGrace = policy.prepareGraceRetry(retryState, first, short429, 'image');
      await vi.runAllTimersAsync();
      await expect(firstGrace).resolves.toBe(true);
      sequence.push((await policy.selectRetryToken(retryState, 'gemini-3-pro-image'))?.id ?? '');
      await expect(policy.prepareGraceRetry(retryState, first, short429, 'image')).resolves.toBe(
        false,
      );
      sequence.push((await policy.selectRetryToken(retryState, 'gemini-3-pro-image'))?.id ?? '');
      const secondGrace = policy.prepareGraceRetry(retryState, second, short429, 'image');
      await vi.runAllTimersAsync();
      await expect(secondGrace).resolves.toBe(true);
      sequence.push((await policy.selectRetryToken(retryState, 'gemini-3-pro-image'))?.id ?? '');

      expect(sequence).toEqual(['acc-1', 'acc-1', 'acc-2', 'acc-2']);
      expect(accountLeaseService.getNextToken).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses source-specific grace buffers and refuses hard quota grace retries', () => {
    const { policy } = createPolicy();
    const structured = new UpstreamRequestError({
      message: 'rate limited',
      status: 429,
      body: JSON.stringify({ error: { details: [{ retryDelay: '1s' }] } }),
    });
    const header = new UpstreamRequestError({
      message: 'rate limited',
      status: 429,
      headers: { retryAfter: '3' },
    });
    const text = new UpstreamRequestError({
      message: 'retry after 3s',
      status: 429,
      body: 'retry after 3s',
    });
    const hardQuota = new UpstreamRequestError({
      message: 'QUOTA_EXHAUSTED',
      status: 429,
      body: 'QUOTA_EXHAUSTED; retry after 1s',
    });
    const quotaResetMetadata = new UpstreamRequestError({
      message: 'rate limited',
      status: 429,
      body: JSON.stringify({ error: { details: [{ metadata: { quotaResetDelay: '1s' } }] } }),
    });

    expect(policy.resolveGraceRetryDelay(structured)).toBe(1200);
    expect(policy.resolveGraceRetryDelay(header)).toBe(3200);
    expect(policy.resolveGraceRetryDelay(text)).toBe(4000);
    expect(policy.resolveGraceRetryDelay(quotaResetMetadata)).toBe(1200);
    expect(policy.resolveGraceRetryDelay(hardQuota)).toBeNull();
  });

  it('keeps the Anthropic grace window at two seconds', () => {
    const { policy } = createPolicy();
    const twoSeconds = new UpstreamRequestError({
      message: 'retry after 2s',
      status: 429,
      body: 'retry after 2s',
    });
    const threeSeconds = new UpstreamRequestError({
      message: 'retry after 3s',
      status: 429,
      body: 'retry after 3s',
    });

    expect(policy.resolveAnthropicGraceRetryDelay(twoSeconds)).toBe(3500);
    expect(policy.resolveAnthropicGraceRetryDelay(threeSeconds)).toBeNull();
  });

  it('preserves the last non-429 terminal failure when later accounts return 429', () => {
    const { policy } = createPolicy();
    const forbidden = new UpstreamRequestError({ message: 'forbidden', status: 403 });
    const rateLimited = new UpstreamRequestError({
      message: 'rate limited',
      status: 429,
      headers: { retryAfter: '23' },
    });

    const allRateLimited = policy.createTokenRetryState();
    policy.recordFailure(allRateLimited, rateLimited);
    const rateLimitedResult = policy.resolveTerminalError(allRateLimited, rateLimited);

    expect(rateLimitedResult).toBeInstanceOf(ProxyAccountUnavailableError);
    expect((rateLimitedResult as ProxyAccountUnavailableError).getStatus()).toBe(429);
    expect((rateLimitedResult as ProxyAccountUnavailableError).retryAfterSeconds).toBe(23);

    const mixedFailures = policy.createTokenRetryState();
    policy.recordFailure(mixedFailures, forbidden);
    policy.recordFailure(mixedFailures, rateLimited);
    const mixedResult = policy.resolveTerminalError(mixedFailures, rateLimited);

    expect(mixedResult).toBe(forbidden);
  });

  it('identifies image 429 failures that must be recorded before grace sleep', () => {
    const { policy } = createPolicy();
    const error = new UpstreamRequestError({ message: 'rate limited', status: 429 });

    expect(policy.shouldRecordImagePenaltyBeforeGrace('gemini-3.1-pro-image', error)).toBe(true);
    expect(policy.shouldRecordImagePenaltyBeforeGrace('gemini-3.1-pro-high', error)).toBe(false);
  });

  it('does not penalise an account for a broken upstream proxy configuration', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-1',
      'gemini-3-flash',
      new UpstreamProxyConfigurationError(),
    );

    expect(accountLeaseService.markAsForbidden).not.toHaveBeenCalled();
    expect(accountLeaseService.markAsRateLimited).not.toHaveBeenCalled();
    expect(accountLeaseService.markFromUpstreamError).not.toHaveBeenCalled();
    expect(accountLeaseService.getRemainingRateLimitWait).not.toHaveBeenCalled();
  });

  it('routes structured upstream errors to account lease upstream error handling', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-1',
      'gemini-3-flash',
      new UpstreamRequestError({
        message: 'quota exhausted',
        status: 429,
        headers: { retryAfter: '30' },
        body: 'quota exhausted',
      }),
    );

    expect(accountLeaseService.recordParityError).toHaveBeenCalledOnce();
    expect(accountLeaseService.markFromUpstreamError).toHaveBeenCalledWith({
      accountIdOrEmail: 'acc-1',
      status: 429,
      retryAfter: '30',
      body: 'quota exhausted',
      model: 'gemini-3-flash',
    });
  });

  it('persists the tracker-clamped wait instead of the raw upstream retry delay', async () => {
    proxyModelAvailabilityStore.clearAccount('acc-clamped');
    const { policy, accountLeaseService } = createPolicy();
    accountLeaseService.getRemainingRateLimitWait.mockReturnValue(300);
    const startedAt = Date.now();

    await policy.applyUpstreamPenalty(
      'acc-clamped',
      'gemini-3.1-pro-high',
      new UpstreamRequestError({
        message: 'quota exhausted',
        status: 429,
        headers: { retryAfter: '3600' },
        body: 'quota_exhausted',
      }),
    );

    const entry = proxyModelAvailabilityStore
      .getSnapshot()
      .find((candidate) => candidate.accountId === 'acc-clamped');
    expect(accountLeaseService.markFromUpstreamError).toHaveBeenCalledBefore(
      accountLeaseService.getRemainingRateLimitWait,
    );
    expect(entry).toEqual(
      expect.objectContaining({
        accountId: 'acc-clamped',
        modelId: 'gemini-3.1-pro-high',
        reason: 'quota_exhausted',
      }),
    );
    expect(entry?.unavailableUntil).toBeGreaterThanOrEqual(startedAt + 300_000);
    expect(entry?.unavailableUntil).toBeLessThanOrEqual(Date.now() + 300_000);
    proxyModelAvailabilityStore.clearAccount('acc-clamped');
  });

  it.each(['gemini-3-pro-image', 'gemini-pro-agent', 'claude-sonnet-4-6-thinking'])(
    'persists compact quota evidence for %s even when the raw marker is past 500 chars',
    async (model) => {
      proxyModelAvailabilityStore.clearAccount('acc-long-image-evidence');
      const { policy, accountLeaseService } = createPolicy();
      accountLeaseService.getRemainingRateLimitWait.mockReturnValue(3600);
      const body = `${'x'.repeat(600)} QUOTA_EXHAUSTED retry after 3600s`;

      await policy.applyUpstreamPenalty(
        'acc-long-image-evidence',
        model,
        new UpstreamRequestError({
          message: 'quota exhausted',
          status: 429,
          body,
        }),
      );

      const entry = proxyModelAvailabilityStore
        .getSnapshot()
        .find((candidate) => candidate.accountId === 'acc-long-image-evidence');
      expect(entry?.message).toBe('QUOTA_EXHAUSTED retry after 3600s');
      expect(entry?.message?.length).toBeLessThan(500);
      proxyModelAvailabilityStore.clearAccount('acc-long-image-evidence');
    },
  );

  it('classifies generic RESOURCE_EXHAUSTED availability as a transient rate limit', async () => {
    proxyModelAvailabilityStore.clearAccount('acc-resource');
    const { policy } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-resource',
      'gemini-3.1-pro-high',
      new UpstreamRequestError({
        message: 'Resource has been exhausted',
        status: 429,
        body: JSON.stringify({
          error: {
            message: 'Resource has been exhausted (e.g. check quota).',
            status: 'RESOURCE_EXHAUSTED',
          },
        }),
      }),
    );

    expect(proxyModelAvailabilityStore.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountId: 'acc-resource',
          modelId: 'gemini-3.1-pro-high',
          reason: 'rate_limited',
        }),
      ]),
    );
    proxyModelAvailabilityStore.clearAccount('acc-resource');
  });

  it('retains persisted quota evidence when a later transient failure sees a long tracker wait', async () => {
    const { policy, accountLeaseService } = createPolicy();
    accountLeaseService.getRemainingRateLimitWait.mockReturnValue(3600);
    const model = 'claude-sonnet-4-6-thinking';
    await policy.applyUpstreamPenalty(
      'acc-existing-quota',
      model,
      new UpstreamRequestError({
        message: 'Resource has been exhausted',
        body: 'RESOURCE_EXHAUSTED',
        status: 429,
      }),
    );
    expect(
      proxyModelAvailabilityStore
        .getSnapshot()
        .find((entry) => entry.accountId === 'acc-existing-quota'),
    ).toMatchObject({
      modelId: model,
      reason: 'quota_exhausted',
      message: 'QUOTA_EXHAUSTED retry after 3600s',
      status: 429,
    });
    proxyModelAvailabilityStore.clearAccount('acc-existing-quota');
  });

  it('clears model-scoped retry state after a successful upstream request', () => {
    proxyModelAvailabilityStore.clearAccount('acc-success');
    proxyModelAvailabilityStore.mark('acc-success', 'gemini-3.1-pro-high', 'rate_limited');
    const { policy, accountLeaseService } = createPolicy();

    policy.markUpstreamSuccess('acc-success', 'gemini-3.1-pro-high');

    expect(accountLeaseService.markModelSuccess).toHaveBeenCalledWith(
      'acc-success',
      'gemini-3.1-pro-high',
    );
    expect(proxyModelAvailabilityStore.getSnapshot()).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountId: 'acc-success',
          modelId: 'gemini-3.1-pro-high',
        }),
      ]),
    );
  });

  it.each([
    [404, 'model_not_supported'],
    [403, 'model_forbidden'],
  ] as const)(
    'keeps image-model %i failures scoped to the affected model',
    async (status, reason) => {
      proxyModelAvailabilityStore.clearAccount('acc-image');
      const { policy, accountLeaseService } = createPolicy();

      await policy.applyUpstreamPenalty(
        'acc-image',
        'gemini-3-pro-image',
        new UpstreamRequestError({
          message:
            status === 404
              ? 'Model gemini-3-pro-image is not supported'
              : 'Access to model gemini-3-pro-image is denied',
          status,
        }),
      );

      expect(accountLeaseService.markAsForbidden).not.toHaveBeenCalled();
      expect(accountLeaseService.markFromUpstreamError).not.toHaveBeenCalled();
      expect(proxyModelAvailabilityStore.getSnapshot()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            accountId: 'acc-image',
            modelId: 'gemini-pro-image',
            reason,
          }),
        ]),
      );
      proxyModelAvailabilityStore.clearAccount('acc-image');
    },
  );

  it('marks string-classified rate limits on generic errors', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty('acc-1', 'gemini-3-flash', new Error('429 quota exceeded'));

    expect(accountLeaseService.recordParityError).toHaveBeenCalledOnce();
    expect(accountLeaseService.markAsRateLimited).not.toHaveBeenCalled();
    expect(accountLeaseService.markFromUpstreamError).toHaveBeenCalledWith({
      accountIdOrEmail: 'acc-1',
      status: 429,
      body: '429 quota exceeded',
      model: 'gemini-3-flash',
      statusInferred: true,
    });
  });
  it('quarantines the account for a VALIDATION_REQUIRED 403', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-validation',
      'gemini-3-flash',
      new UpstreamRequestError({
        message: 'Permission denied',
        status: 403,
        details: [
          {
            type: 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'VALIDATION_REQUIRED',
            domain: 'cloudcode-pa.googleapis.com',
          },
          {
            type: 'type.googleapis.com/google.rpc.Help',
            links: [
              { description: 'Verify your account', url: 'https://accounts.google.com/verify' },
            ],
          },
        ],
      }),
    );

    expect(accountLeaseService.markAsForbidden).not.toHaveBeenCalled();
    expect(accountLeaseService.markFromUpstreamError).not.toHaveBeenCalled();
    expect(accountLeaseService.markValidationRequired).toHaveBeenCalledWith({
      accountId: 'acc-validation',
      verificationUrl: 'https://accounts.google.com/verify',
      description: 'Verify your account',
    });
  });

  it('marks the account as service_disabled for a TOS_VIOLATION 403', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-tos',
      'gemini-3-flash',
      new UpstreamRequestError({
        message:
          'This service has been disabled in this account for violation of Terms of Service.',
        status: 403,
        details: [
          {
            type: 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'TOS_VIOLATION',
            domain: 'cloudcode-pa.googleapis.com',
            metadata: {
              appeal_url: 'https://forms.gle/appeal123',
              appeal_url_link_text: 'Submit Appeal',
            },
          },
        ],
      }),
    );

    expect(accountLeaseService.markAsForbidden).not.toHaveBeenCalled();
    expect(accountLeaseService.markServiceDisabled).toHaveBeenCalledWith({
      accountId: 'acc-tos',
      reason: 'TOS_VIOLATION',
      appealUrl: 'https://forms.gle/appeal123',
      appealLinkText: 'Submit Appeal',
      message: 'This service has been disabled in this account for violation of Terms of Service.',
    });
  });

  it('quarantines an account on an image model ToS violation', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const error = new UpstreamRequestError({
      message: 'Permission denied',
      status: 403,
      details: [{ type: 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'TOS_VIOLATION' }],
    });
    await policy.applyUpstreamPenalty('acc-image-tos', 'gemini-3-image', error);
    expect(accountLeaseService.markServiceDisabled).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acc-image-tos', reason: 'TOS_VIOLATION' }),
    );
  });

  it('triggers circuit breaker and aborts retry on TOS_VIOLATION to prevent cascading bans', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const tosError = new UpstreamRequestError({
      message: 'This service has been disabled in this account for violation of Terms of Service.',
      status: 403,
      details: [
        {
          type: 'type.googleapis.com/google.rpc.ErrorInfo',
          reason: 'TOS_VIOLATION',
          domain: 'cloudcode-pa.googleapis.com',
        },
      ],
    });

    const retryState = policy.createTokenRetryState();
    policy.recordFailure(retryState, tosError);

    expect(retryState.abortRetry).toBe(true);
    expect(retryState.fatalError).toBe(tosError);

    const nextToken = await policy.selectRetryToken(retryState, 'gemini-3-flash');
    expect(nextToken).toBeNull();
    expect(accountLeaseService.getNextToken).not.toHaveBeenCalled();

    const terminalError = policy.resolveTerminalError(retryState, tosError);
    expect(terminalError).toBe(tosError);
  });

  it('rejects immediately when the client has already cancelled the request', async () => {
    const { policy, accountLeaseService } = createPolicy();
    const retryState = policy.createTokenRetryState();
    const controller = new AbortController();
    controller.abort();

    await expect(
      policy.selectRetryToken(retryState, 'gemini-3-flash', undefined, false, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(accountLeaseService.getNextToken).not.toHaveBeenCalled();
  });

  it('marks model availability as capacity_exhausted on 503 MODEL_CAPACITY_EXHAUSTED', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-503',
      'claude-opus-4-6-thinking',
      new UpstreamRequestError({
        message: 'No capacity available for model claude-opus-4-6-thinking on the server',
        status: 503,
        body: '{"error":{"details":[{"reason":"MODEL_CAPACITY_EXHAUSTED"}]}}',
      }),
    );

    expect(accountLeaseService.markAsForbidden).not.toHaveBeenCalled();
    const entry = proxyModelAvailabilityStore
      .getSnapshot()
      .find((e) => e.accountId === 'acc-503' && e.modelId === 'claude-opus-4-6-thinking');
    expect(entry).toBeDefined();
    expect(entry?.reason).toBe('capacity_exhausted');
  });

  it.each([true, false])(
    'retains a specific account restriction alongside a policy denial (policy first: %s)',
    async (policyFirst) => {
      const { policy, accountLeaseService } = createPolicy();
      const details = [{ reason: 'SECURITY_POLICY_VIOLATED' }, { reason: 'TOS_VIOLATION' }];
      await policy.applyUpstreamPenalty(
        'mixed-denial',
        'gemini-3-flash',
        new UpstreamRequestError({
          message: 'Permission denied',
          status: 403,
          details: policyFirst ? details : details.reverse(),
        }),
      );
      expect(accountLeaseService.markServiceDisabled).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ accountId: 'mixed-denial', reason: 'TOS_VIOLATION' }),
      );
      expect(accountLeaseService.markAsForbidden).not.toHaveBeenCalled();
    },
  );
  it('keeps the account in rotation for a SECURITY_POLICY_VIOLATED 403', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-vpcsc',
      'gemini-3-flash',
      new UpstreamRequestError({
        message: 'Request is prohibited by organization policy',
        status: 403,
        details: [{ reason: 'SECURITY_POLICY_VIOLATED' }],
      }),
    );

    expect(accountLeaseService.markAsForbidden).not.toHaveBeenCalled();
    expect(accountLeaseService.markValidationRequired).not.toHaveBeenCalled();
    expect(accountLeaseService.markFromUpstreamError).not.toHaveBeenCalled();
  });

  it('recognises a recoverable 403 from a truncated body alone', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-body',
      'gemini-3-flash',
      new UpstreamRequestError({
        message: 'Permission denied',
        status: 403,
        body: '{"error":{"details":[{"reason":"VALIDATION_REQUIRED","domain":"cloudcode-pa.googleapis.com"',
      }),
    );

    expect(accountLeaseService.markAsForbidden).not.toHaveBeenCalled();
  });

  it('still burns the account on a 403 that names no recoverable condition', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-dead',
      'gemini-3-flash',
      new UpstreamRequestError({
        message: 'The caller does not have permission',
        status: 403,
        body: '{"error":{"status":"PERMISSION_DENIED"}}',
      }),
    );

    expect(accountLeaseService.markAsForbidden).toHaveBeenCalledWith('acc-dead');
  });

  it.each([
    ['acc-location', 'Gemini Code Assist is not currently available in your location.'],
    [
      'acc-license',
      'You are currently configured to use a Google Cloud Project but lack a Gemini Code Assist license. (#3501)',
    ],
  ] as const)(
    'rotates away from a durable provider eligibility 403 for %s',
    async (accountId, message) => {
      const { policy, accountLeaseService } = createPolicy();

      await policy.applyUpstreamPenalty(
        accountId,
        'gemini-3-flash',
        new UpstreamRequestError({
          message,
          status: 403,
          body: JSON.stringify({ error: { message, status: 'PERMISSION_DENIED' } }),
        }),
      );

      expect(accountLeaseService.markAsForbidden).toHaveBeenCalledWith(accountId);
    },
  );

  it('still burns the account on a 401', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-401',
      'gemini-3-flash',
      new UpstreamRequestError({
        message: 'Invalid credentials',
        status: 401,
        details: [{ reason: 'VALIDATION_REQUIRED', domain: 'cloudcode-pa.googleapis.com' }],
      }),
    );

    expect(accountLeaseService.markAsForbidden).toHaveBeenCalledWith('acc-401');
  });

  it('does not mistake a VALIDATION_REQUIRED 403 from another domain for a recoverable one', async () => {
    const { policy, accountLeaseService } = createPolicy();

    await policy.applyUpstreamPenalty(
      'acc-other-domain',
      'gemini-3-flash',
      new UpstreamRequestError({
        message: 'Permission denied',
        status: 403,
        details: [{ reason: 'VALIDATION_REQUIRED', domain: 'example.googleapis.com' }],
      }),
    );

    expect(accountLeaseService.markAsForbidden).toHaveBeenCalledWith('acc-other-domain');
  });
});
