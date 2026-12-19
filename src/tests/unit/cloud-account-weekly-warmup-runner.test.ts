import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import type { CloudAccount, CloudQuotaData } from '@/modules/cloud-account/types';
import { GoogleAPIService } from '@/modules/cloud-account/services/GoogleAPIService';
import { WeeklyWarmupService } from '@/modules/cloud-account/services/WeeklyWarmupService';
import { CloudAccountWeeklyWarmupRunner } from '@/modules/cloud-account/services/cloud-account-weekly-warmup-runner';

vi.mock('@/shared/logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

function account(): CloudAccount {
  return {
    id: 'warmup-account',
    provider: 'google',
    email: 'warmup@example.com',
    token: {
      access_token: 'access',
      refresh_token: 'refresh',
      expires_in: 3600,
      expiry_timestamp: 3600,
      token_type: 'Bearer',
    },
    quota: {
      models: { gemini: { percentage: 10, resetTime: 'later' } },
      ai_credits: { credits: 3, expiryDate: 'later' },
    },
    created_at: 1,
    last_used: 1,
  };
}

describe('cloud account weekly warmup runner', () => {
  const runner = new CloudAccountWeeklyWarmupRunner();
  const executor = { warmup: vi.fn(async () => {}) };

  beforeEach(() => {
    vi.restoreAllMocks();
    runner.start();
    runner.configure(executor);
    vi.spyOn(WeeklyWarmupService, 'isEnabled').mockReturnValue(true);
    vi.spyOn(WeeklyWarmupService, 'run').mockResolvedValue(['warmup-account']);
    vi.spyOn(CloudAccountRepo, 'updateQuota').mockResolvedValue();
    vi.spyOn(CloudAccountRepo, 'getAccount').mockImplementation(async () => account());
  });

  afterEach(async () => {
    runner.cancel();
    await runner.drain();
    vi.restoreAllMocks();
  });

  function manualAccount() {
    const stored = account();
    stored.token.project_id = 'project';
    stored.quota = {
      models: Object.fromEntries(
        ['claude-sonnet-4-6-thinking', 'gemini-3.5-flash-low', 'gemini-3.5-flash-high'].map(
          (model) => [model, { percentage: 90, resetTime: 'later' }],
        ),
      ),
    };
    vi.mocked(CloudAccountRepo.getAccount).mockImplementation(async () => structuredClone(stored));
    return stored;
  }

  it('waits for the final family, merging concurrent clicks and counting partial failure', async () => {
    const stored = manualAccount();
    const last = Promise.withResolvers<void>();
    const warmup = vi.fn().mockResolvedValueOnce(undefined).mockReturnValueOnce(last.promise);
    runner.configure({ warmup });
    vi.mocked(WeeklyWarmupService.isEnabled).mockReturnValue(false);
    let settled = false;
    const first = runner.runManual(stored.id).finally(() => {
      settled = true;
    });
    const second = runner.runManual(stored.id);
    await vi.waitFor(() => expect(warmup).toHaveBeenCalledTimes(2));
    expect(settled).toBe(false);
    expect(warmup.mock.calls.map(([input]) => input.availableModels)).toEqual([
      ['claude-sonnet-4-6-thinking'],
      ['gemini-3.5-flash-high', 'gemini-3.5-flash-low'],
    ]);
    last.reject(new Error('provider rejected'));
    expect(await Promise.all([first, second])).toEqual([
      { succeeded: 1, failed: 1 },
      { succeeded: 1, failed: 1 },
    ]);
    expect(WeeklyWarmupService.run).not.toHaveBeenCalled();
  });

  it('does not send after a project changes during discovery', async () => {
    const stored = manualAccount();
    delete stored.token.project_id;
    vi.spyOn(GoogleAPIService, 'fetchProjectId').mockImplementation(async () => {
      stored.token.project_id = 'replacement';
      return 'previous';
    });
    const warmup = vi.fn();
    runner.configure({ warmup });
    await expect(runner.runManual(stored.id)).rejects.toThrow('Manual warmup interrupted');
    expect(warmup).not.toHaveBeenCalled();
  });

  it('cancels an in-flight manual run and drains it before shutdown', async () => {
    const stored = manualAccount();
    const warmup = vi.fn(
      ({ signal }: { signal?: AbortSignal }) =>
        new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
        }),
    );
    runner.configure({ warmup });
    const pending = expect(runner.runManual(stored.id)).rejects.toThrow(
      'Manual warmup interrupted',
    );
    await vi.waitFor(() => expect(warmup).toHaveBeenCalledOnce());
    runner.cancel();
    await runner.drain();
    await pending;
    expect(warmup).toHaveBeenCalledOnce();
  });

  it('stops sending when the account is disabled between families', async () => {
    const stored = manualAccount();
    const warmup = vi.fn(async () => {
      stored.proxy_enabled = false;
    });
    runner.configure({ warmup });
    expect(await runner.runManual(stored.id)).toEqual({ succeeded: 1, failed: 0 });
    expect(await runner.runManual(stored.id)).toEqual({ succeeded: 0, failed: 0 });
    expect(warmup).toHaveBeenCalledOnce();
  });

  it('persists refreshed quota while retaining cached AI credits', async () => {
    const stored = account();
    vi.spyOn(GoogleAPIService, 'fetchQuota').mockResolvedValue({
      models: { gemini: { percentage: 80, resetTime: 'soon' } },
    });

    await runner.run([stored]);

    expect(WeeklyWarmupService.run).toHaveBeenCalledWith([stored], executor);
    const expectedQuota = {
      models: { gemini: { percentage: 80, resetTime: 'soon' } },
      ai_credits: { credits: 3, expiryDate: 'later' },
    };
    expect(CloudAccountRepo.updateQuota).toHaveBeenCalledWith(
      stored.id,
      expectedQuota,
      expect.any(Function),
    );
    expect(stored.quota).toEqual(account().quota);
  });

  it('does not run when the saved warmup configuration is disabled', async () => {
    vi.mocked(WeeklyWarmupService.isEnabled).mockReturnValue(false);

    await runner.run([account()]);

    expect(WeeklyWarmupService.run).not.toHaveBeenCalled();
    expect(CloudAccountRepo.updateQuota).not.toHaveBeenCalled();
  });

  it('cancels a pending quota fetch and drains before a persistence write', async () => {
    let completeFetch: (quota: CloudQuotaData) => void = () => {};
    vi.spyOn(GoogleAPIService, 'fetchQuota').mockImplementation(
      () =>
        new Promise((resolve) => {
          completeFetch = resolve;
        }),
    );
    const task = runner.run([account()]);
    await vi.waitFor(() => expect(GoogleAPIService.fetchQuota).toHaveBeenCalledOnce());

    runner.cancel();
    const drain = runner.drain();
    completeFetch({ models: {} });
    await Promise.all([task, drain]);

    expect(CloudAccountRepo.updateQuota).not.toHaveBeenCalled();
  });

  it('keeps fetch failures fail-soft without writing quota', async () => {
    vi.spyOn(GoogleAPIService, 'fetchQuota').mockRejectedValue(new Error('provider unavailable'));

    await expect(runner.run([account()])).resolves.toBeUndefined();

    expect(CloudAccountRepo.updateQuota).not.toHaveBeenCalled();
  });
});
