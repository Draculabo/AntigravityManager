import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import { CloudAccountSettingsStore } from '@/modules/cloud-account/persistence/cloud-account-settings-store';
import { hasAccountAccessBlock } from '../utils/accountValidationStatus';
import type { CloudAccount, CloudQuotaGroup, CloudQuotaData } from '@/modules/cloud-account/types';
import {
  type WeeklyQuotaItem,
  getDedicatedQuotaGroupFamilyId,
  selectWeeklyQuotaItems,
} from '@/modules/cloud-account/utils/quota-groups';
import { getQuotaModelFamilyId } from '@/modules/cloud-account/utils/quota-model-families';
import { modelQuotaWindows } from '../utils/quota-windows';
import { normalizeQuotaModelId } from '../utils/quota-group-model-membership';
import { logger } from '@/shared/logging/logger';
import { GoogleAPIService } from './GoogleAPIService';
import { CloudAccountRepo } from '../persistence/cloudHandler';
import {
  CloudAccountRefreshWriteback,
  captureTokenWriteGuard,
} from './cloud-account-refresh-writeback';
import {
  DEFAULT_WEEKLY_WARMUP_CONFIG,
  WeeklyWarmupConfigSchema,
  type WeeklyWarmupConfig,
  type WeeklyWarmupExecutor,
  type WeeklyWarmupGroup,
  type WeeklyWarmupRequest,
} from './weekly-warmup-contract';

const CONFIG_SETTING_KEY = 'weekly_warmup_config';
const HISTORY_SETTING_KEY = 'weekly_warmup_history';
const HISTORY_VERSION = 1;
const HISTORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const TASK_DELAY_MS = 2000;
const MAX_RESET_AGE_MS = 6 * 24 * 60 * 60 * 1000;
const ResetTimeSchema = z.iso.datetime({ offset: true });

const WeeklyWarmupHistorySchema = z.object({
  version: z.literal(HISTORY_VERSION),
  entries: z.record(z.string(), z.number().int().nonnegative()),
});

export type WeeklyWarmupHistory = z.infer<typeof WeeklyWarmupHistorySchema>;

export interface WeeklyWarmupCandidate {
  account: CloudAccount;
  bucketId: string;
  group: WeeklyWarmupGroup;
  historyKey: string;
  model: WeeklyWarmupRequest['model'];
  availableModels: readonly string[];
  resetTimestamp: number;
}

interface WeeklyWarmupRunOptions {
  now?: number;
  wait?: (milliseconds: number) => Promise<void>;
}

function parseResetTimestamp(value: string): number | null {
  if (!ResetTimeSchema.safeParse(value).success) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export const REPRESENTATIVE_MODELS: Record<WeeklyWarmupGroup, WeeklyWarmupRequest['model']> = {
  claude: 'claude-sonnet-4-6',
  gemini: 'gemini-3-flash',
};

function classifyGroup(groupName: string, bucketId: string): WeeklyWarmupGroup {
  const normalized = `${groupName} ${bucketId}`.toLowerCase();
  return normalized.includes('claude') || normalized.includes('3p') ? 'claude' : 'gemini';
}

function createHistoryKey(accountId: string, bucketId: string, resetTimestamp: number): string {
  return JSON.stringify([accountId, bucketId, 'weekly', resetTimestamp]);
}

function defaultHistory(): WeeklyWarmupHistory {
  return { version: HISTORY_VERSION, entries: {} };
}

export function canWarmAccount(account: CloudAccount): boolean {
  if (account.provider !== 'google' || account.proxy_enabled === false) {
    return false;
  }
  if (account.status && account.status !== 'active') {
    return false;
  }
  if (hasAccountAccessBlock(account)) {
    return false;
  }
  return !account.quota?.is_forbidden && !account.quota?.isForbidden;
}

async function isStillEligible(accountId: string, writeback: CloudAccountRefreshWriteback) {
  const current = await CloudAccountRepo.getAccount(accountId);
  writeback.guard(current);
  return current && canWarmAccount(current);
}

function supportsRepresentativeModel(group: CloudQuotaGroup): boolean {
  const family = getDedicatedQuotaGroupFamilyId(group);
  if (family === undefined) {
    return true;
  }
  const model = REPRESENTATIVE_MODELS[classifyGroup(group.display_name, '')];
  return family === getQuotaModelFamilyId(model);
}

function availableWarmupModels(
  models: CloudQuotaData['models'],
  groups: CloudQuotaGroup[],
  item: WeeklyQuotaItem,
  group: WeeklyWarmupGroup,
): string[] {
  const bucketId = item.bucket.bucket_id;
  const quotaGroup = groups.find(
    (entry) =>
      entry.display_name.replace(/\s+models?$/i, '').trim() === item.groupName &&
      entry.buckets.some((bucket) => bucket.bucket_id === bucketId),
  );
  if (!quotaGroup) {
    return [];
  }

  const quota = { models, quota_groups: [quotaGroup] };
  const family = getQuotaModelFamilyId(REPRESENTATIVE_MODELS[group]);
  const available: string[] = [];
  for (const model of new Set(Object.keys(models).map(normalizeQuotaModelId))) {
    if (getQuotaModelFamilyId(model) !== family) {
      continue;
    }
    if (modelQuotaWindows(quota, model).some((bucket) => bucket.bucket_id === bucketId)) {
      available.push(model);
    }
  }
  return available.sort();
}

export function selectWeeklyWarmupCandidates(
  accounts: CloudAccount[],
  config: WeeklyWarmupConfig,
  history: WeeklyWarmupHistory,
  now: number,
): WeeklyWarmupCandidate[] {
  if (!config.enabled) {
    return [];
  }

  const enabledGroups = new Set(config.groups);
  const seen = new Set<string>();
  const candidates: WeeklyWarmupCandidate[] = [];
  for (const account of accounts) {
    if (!canWarmAccount(account) || !account.quota) {
      continue;
    }
    const groups = (account.quota.quota_groups ?? []).filter(supportsRepresentativeModel);
    for (const item of selectWeeklyQuotaItems(groups)) {
      const resetTimestamp = parseResetTimestamp(item.resetTime);
      if (item.bucket.remaining_fraction < 0.999 || resetTimestamp === null) {
        continue;
      }
      const age = now - resetTimestamp;
      if (age < 0 || age >= MAX_RESET_AGE_MS) {
        continue;
      }

      const group = classifyGroup(item.groupName, item.bucket.bucket_id);
      if (!enabledGroups.has(group)) {
        continue;
      }
      const availableModels = availableWarmupModels(
        account.quota.models ?? {},
        groups,
        item,
        group,
      );
      if (availableModels.length === 0) {
        logger.info(
          `Weekly warmup skipped: account=${account.id} bucket=${item.bucket.bucket_id} has no advertised model in the selected quota family`,
        );
        continue;
      }

      const historyKey = createHistoryKey(account.id, item.bucket.bucket_id, resetTimestamp);
      if (history.entries[historyKey] !== undefined || seen.has(historyKey)) {
        continue;
      }
      seen.add(historyKey);

      candidates.push({
        account,
        bucketId: item.bucket.bucket_id,
        group,
        historyKey,
        model: REPRESENTATIVE_MODELS[group],
        availableModels,
        resetTimestamp,
      });
    }
  }
  return candidates;
}

export class WeeklyWarmupService {
  private static activeRun: Promise<string[]> | null = null;
  private static controller: AbortController | null = null;
  private static cancellationEpoch = 0;
  private static persistenceFailed = false;

  static cancel(): void {
    this.cancellationEpoch++;
    this.controller?.abort();
  }

  static resetStateForTesting(): void {
    this.cancel();
    this.activeRun = null;
    this.persistenceFailed = false;
  }

  static getConfig(): WeeklyWarmupConfig {
    const raw = CloudAccountSettingsStore.readSetting(CONFIG_SETTING_KEY);
    return WeeklyWarmupConfigSchema.parse(raw === undefined ? DEFAULT_WEEKLY_WARMUP_CONFIG : raw);
  }

  static setConfig(config: WeeklyWarmupConfig): void {
    CloudAccountSettingsStore.setSetting(
      CONFIG_SETTING_KEY,
      WeeklyWarmupConfigSchema.parse(config),
    );
    this.cancel();
  }

  static isEnabled(): boolean {
    try {
      const config = this.getConfig();
      return config.enabled && config.groups.length > 0 && !this.persistenceFailed;
    } catch {
      logger.warn('Weekly warmup disabled: configuration is unavailable or invalid');
      return false;
    }
  }

  static async run(
    accounts: CloudAccount[],
    executor: WeeklyWarmupExecutor,
    options: WeeklyWarmupRunOptions = {},
  ): Promise<string[]> {
    const snapshot = structuredClone(accounts);
    const epoch = this.cancellationEpoch;
    if (this.activeRun) {
      await this.activeRun;
      if (epoch !== this.cancellationEpoch) {
        return [];
      }
      return this.run(snapshot, executor, options);
    }
    if (!this.isEnabled()) {
      return [];
    }
    const controller = new AbortController();
    this.controller = controller;
    const task = this.performRun(snapshot, executor, options, controller.signal);
    this.activeRun = task;
    try {
      return await task;
    } finally {
      this.activeRun = null;
      this.controller = null;
    }
  }

  private static async performRun(
    accounts: CloudAccount[],
    executor: WeeklyWarmupExecutor,
    options: WeeklyWarmupRunOptions,
    signal: AbortSignal,
  ): Promise<string[]> {
    const now = options.now ?? Date.now();
    const wait = options.wait ?? delay;
    const warmedAccountIds = new Set<string>();
    let history: WeeklyWarmupHistory;
    let candidates: WeeklyWarmupCandidate[];
    try {
      history = this.loadHistory();
      if (this.pruneHistory(history, now)) {
        this.saveHistory(history);
      }
      candidates = selectWeeklyWarmupCandidates(accounts, this.getConfig(), history, now);
    } catch (error) {
      this.persistenceFailed = true;
      logger.warn(
        'Weekly warmup paused until restart: configuration or history could not be read safely',
        error,
      );
      return [];
    }

    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[index];
      if (signal.aborted || !this.isEnabled()) {
        break;
      }
      let accepted = false;
      try {
        const writeback = new CloudAccountRefreshWriteback(candidate.account);
        if (!(await isStillEligible(candidate.account.id, writeback))) {
          continue;
        }
        if (signal.aborted || !this.isEnabled()) {
          break;
        }
        if (!candidate.account.token.project_id?.trim()) {
          const tokenGuard = captureTokenWriteGuard(candidate.account);
          const projectId = await GoogleAPIService.fetchProjectId(
            candidate.account.token.access_token,
            candidate.account.proxy_url,
          );
          if (signal.aborted) {
            break;
          }
          if (!projectId?.trim()) {
            throw new Error('Weekly warmup project context is unavailable');
          }
          const token = { ...candidate.account.token, project_id: projectId.trim() };
          await CloudAccountRepo.updateToken(candidate.account.id, token, tokenGuard);
          candidate.account.token = token;
        }
        if (signal.aborted) {
          break;
        }
        if (!(await isStillEligible(candidate.account.id, writeback))) {
          continue;
        }
        if (signal.aborted || !this.isEnabled()) {
          break;
        }
        await executor.warmup({
          accessToken: candidate.account.token.access_token,
          model: candidate.model,
          availableModels: candidate.availableModels,
          projectId: candidate.account.token.project_id,
          upstreamProxyUrl: candidate.account.proxy_url,
          signal,
        });
        accepted = true;
        if (signal.aborted) {
          break;
        }
        // Acceptance can already consume quota. Retain its cycle history even if context changed,
        // but never use that old completion to refresh replacement-account quota.
        history.entries[candidate.historyKey] = options.now ?? Date.now();
        let saved = true;
        try {
          this.saveHistory(history);
        } catch (error) {
          saved = false;
          this.persistenceFailed = true;
          logger.warn(
            'Weekly warmup paused until restart: successful request history could not be persisted',
            error,
          );
        }
        await writeback.assertCurrent();
        warmedAccountIds.add(candidate.account.id);
        if (!saved) {
          break;
        }
        logger.info(
          `Weekly warmup succeeded for account=${candidate.account.id} bucket=${candidate.bucketId} model=${candidate.model}`,
        );
      } catch (error) {
        logger.warn(
          `${accepted ? 'Weekly warmup accepted but account follow-up failed' : 'Weekly warmup failed'} for account=${candidate.account.id} bucket=${candidate.bucketId} model=${candidate.model}`,
          error,
        );
      }

      if (index + 1 < candidates.length && !signal.aborted) {
        await wait(TASK_DELAY_MS);
      }
    }

    return Array.from(warmedAccountIds);
  }

  private static loadHistory(): WeeklyWarmupHistory {
    const raw = CloudAccountSettingsStore.readSetting(HISTORY_SETTING_KEY);
    const history = WeeklyWarmupHistorySchema.parse(raw === undefined ? defaultHistory() : raw);
    const entries: WeeklyWarmupHistory['entries'] = {};
    for (const [key, completedAt] of Object.entries(history.entries)) {
      const parts = z
        .tuple([
          z.string(),
          z.string(),
          z.literal('weekly'),
          z.union([z.string(), z.number().int().nonnegative()]),
        ])
        .parse(JSON.parse(key));
      const resetTimestamp =
        typeof parts[3] === 'number' ? parts[3] : parseResetTimestamp(parts[3]);
      if (resetTimestamp === null) {
        throw new Error('Invalid weekly warmup history timestamp');
      }
      const canonicalKey = createHistoryKey(parts[0], parts[1], resetTimestamp);
      entries[canonicalKey] = Math.max(entries[canonicalKey] ?? 0, completedAt);
    }
    return { version: HISTORY_VERSION, entries };
  }

  private static pruneHistory(history: WeeklyWarmupHistory, now: number): boolean {
    let changed = false;
    for (const [key, timestamp] of Object.entries(history.entries)) {
      if (now - timestamp > HISTORY_RETENTION_MS) {
        delete history.entries[key];
        changed = true;
      }
    }
    return changed;
  }

  private static saveHistory(history: WeeklyWarmupHistory): void {
    CloudAccountSettingsStore.setSetting(HISTORY_SETTING_KEY, history);
  }
}
