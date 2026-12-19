import { mergeQuotaWindows } from '../utils/quota-windows';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import type { CloudAccount } from '@/modules/cloud-account/types';
import { logger } from '@/shared/logging/logger';
import { GoogleAPIService } from './GoogleAPIService';
import { getQuotaModelFamilyId } from '../utils/quota-model-families';
import { normalizeQuotaModelId } from '../utils/quota-group-model-membership';
import type { ManualWarmupResult } from './weekly-warmup-contract';
import { WeeklyWarmupService, canWarmAccount, REPRESENTATIVE_MODELS } from './WeeklyWarmupService';
import {
  captureTokenWriteGuard,
  CloudAccountRefreshWriteback,
} from './cloud-account-refresh-writeback';
import { CloudAccountQuotaObservation } from './cloud-account-quota-observation';
import type { WeeklyWarmupExecutor } from './weekly-warmup-contract';

/** Runs quota writes after warmup under the same runtime that owns the accounts. */
export class CloudAccountWeeklyWarmupRunner {
  private executor: WeeklyWarmupExecutor | null = null;
  private readonly manual = new Map<
    string,
    { controller: AbortController; task: Promise<ManualWarmupResult> }
  >();
  private stopped = false;
  private epoch = 0;
  private readonly active = new Set<Promise<void>>();

  configure(executor: WeeklyWarmupExecutor): void {
    this.executor = executor;
  }

  start(): void {
    this.stopped = false;
  }

  cancel(): void {
    this.stopped = true;
    this.epoch += 1;
    for (const run of this.manual.values()) {
      run.controller.abort();
    }
    WeeklyWarmupService.cancel();
  }

  async drain(): Promise<void> {
    await Promise.allSettled([
      ...this.active,
      ...Array.from(this.manual.values(), (run) => run.task),
    ]);
  }

  resetStateForTesting(): void {
    this.cancel();
    this.executor = null;
  }

  async runManual(accountId: string): Promise<ManualWarmupResult> {
    if (this.stopped || !this.executor) {
      throw new Error('Warmup is unavailable');
    }
    const existing = this.manual.get(accountId);
    if (existing) {
      return existing.task;
    }
    const controller = new AbortController();
    const task = this.performManual(accountId, this.executor, controller.signal).catch(() => {
      logger.warn(
        controller.signal.aborted
          ? 'Manual warmup cancelled'
          : 'Manual warmup interrupted before batch completion',
      );
      throw new Error('Manual warmup interrupted');
    });
    this.manual.set(accountId, { controller, task });
    try {
      return await task;
    } finally {
      this.manual.delete(accountId);
    }
  }

  private async performManual(
    accountId: string,
    executor: WeeklyWarmupExecutor,
    signal: AbortSignal,
  ): Promise<ManualWarmupResult> {
    const account = await CloudAccountRepo.getAccount(accountId);
    const result = { succeeded: 0, failed: 0 };
    if (!account || !canWarmAccount(account)) {
      return result;
    }
    const guard = captureTokenWriteGuard(account);
    let projectId = account.token.project_id?.trim();
    const seen = new Set<string>();
    for (const model of Object.values(REPRESENTATIVE_MODELS)) {
      signal.throwIfAborted();
      const current = await CloudAccountRepo.getAccount(accountId);
      guard(current);
      if (!current || !canWarmAccount(current)) {
        break;
      }
      const family = getQuotaModelFamilyId(model);
      const availableModels = Object.entries(current.quota?.models ?? {})
        .filter(([, quota]) => quota.percentage > 0)
        .map(([id]) => normalizeQuotaModelId(id))
        .filter((id) => getQuotaModelFamilyId(id) === family)
        .sort();
      if (!availableModels.length || seen.has(family)) {
        continue;
      }
      // Each route is constrained to the advertised tiers of this family.
      seen.add(family);
      projectId ||= (
        await GoogleAPIService.fetchProjectId(current.token.access_token, current.proxy_url)
      )?.trim();
      if (!projectId) {
        throw new Error('Missing project context');
      }
      const latest = await CloudAccountRepo.getAccount(accountId);
      guard(latest);
      signal.throwIfAborted();
      if (!latest || !canWarmAccount(latest)) {
        break;
      }
      try {
        await executor.warmup({
          model,
          availableModels,
          accessToken: latest.token.access_token,
          projectId,
          upstreamProxyUrl: latest.proxy_url,
          signal,
        });
        result.succeeded++;
      } catch {
        signal.throwIfAborted();
        result.failed++;
        logger.warn('Manual warmup could not complete a model family');
      }
    }
    return result;
  }

  schedule(accounts: CloudAccount[]): void {
    this.run(accounts).catch(() => {
      logger.warn('Weekly warmup refresh could not complete');
    });
  }

  async run(accounts: CloudAccount[]): Promise<void> {
    if (this.stopped || !WeeklyWarmupService.isEnabled()) {
      return;
    }
    if (!this.executor) {
      logger.warn('Weekly warmup is enabled, but no executor is configured');
      return;
    }

    const epoch = this.epoch;
    const task = this.perform(structuredClone(accounts), this.executor, epoch);
    this.active.add(task);
    try {
      await task;
    } finally {
      this.active.delete(task);
    }
  }

  private async perform(
    accounts: CloudAccount[],
    executor: WeeklyWarmupExecutor,
    epoch: number,
  ): Promise<void> {
    const warmedAccountIds = await WeeklyWarmupService.run(accounts, executor);
    for (const accountId of warmedAccountIds) {
      if (this.stopped || epoch !== this.epoch) {
        break;
      }
      const account = accounts.find((candidate) => candidate.id === accountId);
      if (!account) {
        continue;
      }
      const observation = new CloudAccountQuotaObservation(accountId);
      const writeback = new CloudAccountRefreshWriteback(account, observation);
      try {
        const current = await CloudAccountRepo.getAccount(accountId);
        writeback.guard(current);
        if (this.stopped || epoch !== this.epoch) {
          break;
        }
        const refreshedQuota = await GoogleAPIService.fetchQuota(
          account.token.access_token,
          account.proxy_url,
          undefined,
          undefined,
          account.token.project_id,
        );
        if (this.stopped || epoch !== this.epoch) {
          break;
        }
        await writeback.assertCurrent();
        observation.accept();
        const quota = {
          ...refreshedQuota,
          ai_credits: refreshedQuota.ai_credits ?? current?.quota?.ai_credits,
        };
        await CloudAccountRepo.updateQuota(
          account.id,
          mergeQuotaWindows(account.quota, quota),
          writeback.guard,
        );
        await writeback.assertCurrent();
      } catch (error) {
        logger.warn(`Failed to refresh quota after weekly warmup for account=${account.id}`, error);
        if (!this.stopped && epoch === this.epoch && observation.isCurrent()) {
          try {
            await writeback.assertCurrent(error);
            observation.accept(error);
          } catch (guardError) {
            logger.warn('Skipped superseded warmup quota completion', guardError);
          }
        }
      } finally {
        observation.close();
      }
    }
  }
}

export const cloudAccountWeeklyWarmupRunner = new CloudAccountWeeklyWarmupRunner();
