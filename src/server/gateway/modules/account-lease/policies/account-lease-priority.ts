import { weeklyBoostWindow } from '@/modules/cloud-account/utils/weekly-boost';
import type { CloudQuotaData } from '@/modules/cloud-account/types';
import { getQuotaGroupModelMembership } from '@/modules/cloud-account/utils/quota-group-model-membership';
import {
  isExhaustedQuotaWindow,
  isWeeklyWindow,
} from '@/modules/cloud-account/utils/quota-windows';
import type { AccountLeaseSelectionToken } from '../interfaces/account-lease-token-types';
import type {
  AccountLeaseSelectionEntry,
  AccountLeaseSelectionRequest,
} from './account-lease-selection.policy';

const WEEKLY_PRIORITY_WINDOW_MS = 24 * 60 * 60 * 1000;

function validPriority(priority: number | undefined): priority is number {
  return priority !== undefined && Number.isInteger(priority) && priority >= 1 && priority <= 100;
}

// Compound suffixes take precedence over their final effort segment.
const MODEL_SUFFIXES = [
  '-tiered-xhigh',
  '-tiered-high',
  '-tiered-medium',
  '-tiered-low',
  '-extra-low',
  '-xhigh',
  '-high',
  '-medium',
  '-low',
  '-thinking',
  '-tiered',
  '-sonar',
  '@default',
];
const IMAGE_SUFFIXES = [
  '-preview',
  '-1k',
  '-2k',
  '-4k',
  '-8k',
  '-16x9',
  '-9x16',
  '-1x1',
  '-3x4',
  '-4x3',
  '-high',
  '-medium',
  '-extra-low',
  '-low',
  '-tiered',
];

function imageBaseModel(id: string): string {
  let end = id.length;
  while (end > 0) {
    const suffix = IMAGE_SUFFIXES.find((value) => id.endsWith(value, end));
    if (!suffix) {
      break;
    }
    end -= suffix.length;
  }
  return id.slice(0, end);
}

function modelPriority(models: Record<string, number>, model: string) {
  let id = model
    .trim()
    .toLowerCase()
    .replace(/^models\//, '');
  for (let depth = 0; depth <= 4; depth++) {
    if (Object.hasOwn(models, id) && validPriority(models[id])) {
      return models[id];
    }
    const suffix = MODEL_SUFFIXES.find((value) => id.endsWith(value));
    if (!suffix) {
      break;
    }
    id = id.slice(0, -suffix.length);
  }
  const image = imageBaseModel(id);
  if (Object.hasOwn(models, image) && validPriority(models[image])) {
    return models[image];
  }
}

export function getAccountProxyPriority<T extends AccountLeaseSelectionToken>(
  accountId: string,
  token: T,
  request: AccountLeaseSelectionRequest<T>,
): number {
  const overrides = token.proxy_priority_overrides;
  if (request.model && overrides) {
    const model = (request.resolvePriorityModel?.(accountId, request.model) ?? request.model)
      .trim()
      .replace(/^models\//i, '')
      .toLowerCase();
    if (overrides.models) {
      const value =
        modelPriority(overrides.models, request.model) ?? modelPriority(overrides.models, model);
      if (value !== undefined) {
        return value;
      }
    }
    const priority = model.startsWith('gemini-')
      ? overrides.gemini
      : model.startsWith('claude-')
        ? overrides.claude
        : undefined;
    if (validPriority(priority)) {
      return priority;
    }
  }
  return validPriority(token.proxy_priority) ? token.proxy_priority : 50;
}

export function getWeeklyQuotaResetAt(
  quota: CloudQuotaData | undefined,
  model: string,
  now: number,
): number | undefined {
  const weekly = (quota?.quota_groups ?? [])
    .filter((group) => getQuotaGroupModelMembership(group, model) === 'authoritative')
    .flatMap((group) => group.buckets.filter(isWeeklyWindow));
  if (
    weekly.length === 0 ||
    weekly.some(
      (bucket) =>
        !Number.isFinite(bucket.remaining_fraction) ||
        bucket.remaining_fraction > 1 ||
        isExhaustedQuotaWindow(bucket) ||
        bucket.remaining_fraction <= 0 ||
        !Number.isFinite(Date.parse(bucket.reset_time)),
    )
  ) {
    return undefined;
  }
  // Conflicting cycle observations cannot establish a single expiry to prioritize.
  const resets = new Set(weekly.map((bucket) => Date.parse(bucket.reset_time)));
  if (resets.size !== 1) {
    return undefined;
  }
  const resetAt = weekly[0] ? Date.parse(weekly[0].reset_time) : undefined;
  return resetAt !== undefined && resetAt > now && resetAt - now <= WEEKLY_PRIORITY_WINDOW_MS
    ? resetAt
    : undefined;
}

function highestPriorityGroup<T extends AccountLeaseSelectionToken>(
  candidates: Array<AccountLeaseSelectionEntry<T>>,
  request: AccountLeaseSelectionRequest<T>,
): Array<AccountLeaseSelectionEntry<T>> {
  if (candidates.length === 0) {
    return [];
  }
  const ranked = candidates.map((entry) => ({
    entry,
    priority: getAccountProxyPriority(...entry, request),
  }));
  const minimum = Math.min(...ranked.map(({ priority }) => priority));
  return ranked.filter(({ priority }) => priority === minimum).map(({ entry }) => entry);
}

export function weeklyQuotaPriorityCandidates<T extends AccountLeaseSelectionToken>(
  candidates: Array<AccountLeaseSelectionEntry<T>>,
  request: AccountLeaseSelectionRequest<T>,
): Array<AccountLeaseSelectionEntry<T>> {
  const boost = request.config.weeklyBoost;
  if (boost && request.model) {
    const targets = new Map(boost.targets.map((target) => [target.id, target.resetAt]));
    const route = request.model;
    const selected = candidates.filter(([id, token]) => {
      const reset = targets.get(id);
      if (!reset || reset <= request.now) {
        return false;
      }
      const actual = request.resolvePriorityModel?.(id, route) ?? route;
      return weeklyBoostWindow(token.quota, boost.family, actual, request.now)?.resetAt === reset;
    });
    if (selected.length) {
      return selected;
    }
  }
  if (
    !request.config.weeklyQuotaPriorityEnabled ||
    !request.model ||
    !request.getWeeklyQuotaResetAt
  ) {
    return [];
  }
  const readReset = request.getWeeklyQuotaResetAt;
  const model = request.model;
  const observed = candidates.map((entry) => ({
    entry,
    resetAt: readReset(entry[0], entry[1], model, request.now),
  }));
  const resets = observed.flatMap(({ resetAt }) =>
    resetAt !== undefined &&
    Number.isFinite(resetAt) &&
    resetAt > request.now &&
    resetAt - request.now <= WEEKLY_PRIORITY_WINDOW_MS
      ? [resetAt]
      : [],
  );
  if (resets.length === 0) {
    return [];
  }
  const earliest = Math.min(...resets);
  return highestPriorityGroup(
    observed.filter(({ resetAt }) => resetAt === earliest).map(({ entry }) => entry),
    request,
  );
}

export function accountPriorityCandidates<T extends AccountLeaseSelectionToken>(
  candidates: Array<AccountLeaseSelectionEntry<T>>,
  request: AccountLeaseSelectionRequest<T>,
): Array<AccountLeaseSelectionEntry<T>> {
  const weekly = weeklyQuotaPriorityCandidates(candidates, request);
  return weekly.length > 0 ? weekly : highestPriorityGroup(candidates, request);
}
