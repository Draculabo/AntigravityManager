import { differenceInHours, differenceInMinutes, isBefore } from 'date-fns';
import { modelQuotaWindows, isWeeklyWindow } from './quota-windows';
import type { QuotaWindow } from './quota-groups';
import { normalizeQuotaModelId } from './quota-group-model-membership';
import type { CloudAccount, CloudQuotaBucket, CloudQuotaData } from '@/modules/cloud-account/types';
import { aggregateVisibleQuotaModelFamilies } from '@/modules/cloud-account/utils/quota-model-families';
import {
  applyQuotaLowerBound,
  collectQuotaGroupBucketPercentages,
  getMinimumQuotaPercentage,
} from '@/modules/cloud-account/utils/quota-groups';

const HIGH_QUOTA_PERCENTAGE = 80;
const MEDIUM_QUOTA_PERCENTAGE = 20;
const CLAUDE_GROUP_MATCH_TOKENS = ['claude', 'gpt', '3p'] as const;

export type QuotaStatus = 'high' | 'medium' | 'low';
export type AccountSortKey =
  | { model: string }
  | 'recently-used'
  | 'quota-overall'
  | 'quota-claude'
  | 'quota-pro3'
  | 'quota-flash';

export interface ResetTimeLabelOptions {
  prefix: string;
  unknown: string;
}

export function getQuotaStatus(percentage: number): QuotaStatus {
  if (percentage > HIGH_QUOTA_PERCENTAGE) {
    return 'high';
  }

  if (percentage > MEDIUM_QUOTA_PERCENTAGE) {
    return 'medium';
  }

  return 'low';
}

export function clampQuotaPercentage(percentage: number): number {
  return Math.max(0, Math.min(100, percentage));
}

export function roundQuotaPercentage(value: number): number {
  return Math.round(value * 10) / 10;
}

export function formatAiCreditsAmount(credits: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
  }).format(credits);
}

export function parseQuotaResetTime(value: string | undefined | null): Date | null {
  if (!value) {
    return null;
  }

  const normalized = value.trim();
  if (normalized === '') {
    return null;
  }

  const numericTimestamp = /^\d+$/.test(normalized) ? Number(normalized) : null;
  const timestamp =
    numericTimestamp === null
      ? new Date(normalized)
      : new Date(normalized.length <= 10 ? numericTimestamp * 1000 : numericTimestamp);

  return Number.isNaN(timestamp.getTime()) ? null : timestamp;
}

export function formatTimeRemaining(dateStr: string): string | null {
  const targetDate = parseQuotaResetTime(dateStr);
  if (!targetDate) {
    return null;
  }

  const now = new Date();
  if (isBefore(targetDate, now)) {
    return '0h 0m';
  }

  const diffHrs = Math.max(0, differenceInHours(targetDate, now));
  const diffMins = Math.max(0, differenceInMinutes(targetDate, now) - diffHrs * 60);
  if (diffHrs >= 24) {
    const diffDays = Math.floor(diffHrs / 24);
    const remainingHrs = diffHrs % 24;
    return `${diffDays}d ${remainingHrs}h`;
  }

  return `${diffHrs}h ${diffMins}m`;
}

export function formatResetTimeLabel(
  resetTime: string | undefined,
  labels: ResetTimeLabelOptions,
): string {
  if (!resetTime) {
    return labels.unknown;
  }

  const remaining = formatTimeRemaining(resetTime);
  if (!remaining) {
    return labels.unknown;
  }

  return `${labels.prefix}: ${remaining}`;
}

export function formatResetTimeTitle(
  resetTime: string | undefined,
  resetTimeLabel: string,
): string | undefined {
  if (!resetTime) {
    return undefined;
  }

  const resetDate = parseQuotaResetTime(resetTime);
  if (!resetDate) {
    return undefined;
  }

  return `${resetTimeLabel}: ${resetDate.toLocaleString()}`;
}

function getVisibleModelEntries(
  account: Pick<CloudAccount, 'quota'>,
  modelVisibility: Record<string, boolean>,
): Array<[string, NonNullable<CloudAccount['quota']>['models'][string]]> {
  if (!account.quota?.models) {
    return [];
  }
  return Object.entries(aggregateVisibleQuotaModelFamilies(account.quota.models, modelVisibility));
}

function getAveragePercentage(
  modelEntries: Array<[string, NonNullable<CloudAccount['quota']>['models'][string]]>,
): number {
  if (modelEntries.length === 0) {
    return 0;
  }

  return modelEntries.reduce((sum, [, model]) => sum + model.percentage, 0) / modelEntries.length;
}

export function getQuotaGroupBucketPercentages(
  account: Pick<CloudAccount, 'quota'>,
  matchTokens?: readonly string[],
): number[] {
  return collectQuotaGroupBucketPercentages(account.quota?.quota_groups, matchTokens);
}

export function getLowestEffectiveQuotaPercentage(
  account: Pick<CloudAccount, 'quota'>,
): number | null {
  const modelPercentages = Object.values(account.quota?.models ?? {}).map(
    (model) => model.percentage,
  );
  const groupPercentages = getQuotaGroupBucketPercentages(account);

  return getMinimumQuotaPercentage([...modelPercentages, ...groupPercentages]);
}

function modelMatchesText(modelName: string, displayName: string | undefined, pattern: RegExp) {
  return pattern.test(modelName) || pattern.test(displayName || '');
}

function matchesQuotaWindow(bucket: CloudQuotaBucket, window: QuotaWindow): boolean {
  switch (window) {
    case 'both':
      return true;
    case 'weekly':
      return isWeeklyWindow(bucket);
    case '5h':
      return /5h|5_hour/i.test(bucket.window + ' ' + bucket.bucket_id);
  }
}

function modelSortPercentage(
  quota: CloudQuotaData | undefined,
  modelId: string,
  window: QuotaWindow,
): number {
  const model = normalizeQuotaModelId(modelId);
  const percentages: number[] = [];
  for (const bucket of modelQuotaWindows(quota, model)) {
    if (matchesQuotaWindow(bucket, window)) {
      percentages.push(100 * bucket.remaining_fraction);
    }
  }

  if (window !== 'weekly') {
    const entry = Object.entries(quota?.models ?? {}).find(
      ([id]) => normalizeQuotaModelId(id) === model,
    );
    if (entry && Number.isFinite(entry[1].percentage)) {
      percentages.push(entry[1].percentage);
    }
  }
  return getMinimumQuotaPercentage(percentages) ?? -1;
}

export function getAccountSortValue(
  account: Pick<CloudAccount, 'quota'>,
  sortKey: AccountSortKey,
  modelVisibility: Record<string, boolean> = {},
  window: QuotaWindow = 'both',
): number {
  if (typeof sortKey === 'object') {
    return modelSortPercentage(account.quota, sortKey.model, window);
  }

  const visibleModelEntries = getVisibleModelEntries(account, modelVisibility);
  if (visibleModelEntries.length === 0) {
    return 0;
  }

  switch (sortKey) {
    case 'quota-overall':
      return (
        applyQuotaLowerBound(
          getAveragePercentage(visibleModelEntries),
          getMinimumQuotaPercentage(getQuotaGroupBucketPercentages(account)),
        ) ?? 0
      );
    case 'quota-claude': {
      const claude = visibleModelEntries.filter(([modelName, model]) =>
        modelMatchesText(modelName, model.display_name, /claude/i),
      );
      return (
        applyQuotaLowerBound(
          claude.length > 0 ? getAveragePercentage(claude) : null,
          getMinimumQuotaPercentage(
            getQuotaGroupBucketPercentages(account, CLAUDE_GROUP_MATCH_TOKENS),
          ),
        ) ?? 0
      );
    }
    case 'quota-pro3': {
      const pro3 = visibleModelEntries.filter(([modelName, model]) =>
        modelMatchesText(modelName, model.display_name, /pro/i),
      );
      return getAveragePercentage(pro3);
    }
    case 'quota-flash': {
      const flash = visibleModelEntries.filter(([modelName, model]) =>
        modelMatchesText(modelName, model.display_name, /flash/i),
      );
      return getAveragePercentage(flash);
    }
    default:
      return 0;
  }
}
