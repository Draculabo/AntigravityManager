import type { WeeklyBoost } from '@/modules/config/types';
import type { CloudAccountView } from '../services/cloud-account-view';
import type { CloudQuotaData } from '../types';
import { getCloudAccountHealthBlockKind } from './accountValidationStatus';
import { normalizeQuotaModelId } from './quota-group-model-membership';
import { modelQuotaWindows, isWeeklyWindow, isExhaustedQuotaWindow } from './quota-windows';

type Family = WeeklyBoost['family'];
const DAY = 86_400_000;

export function weeklyBoostWindow(
  quota: CloudQuotaData | undefined,
  family: Family,
  model: string,
  now: number,
) {
  if (!normalizeQuotaModelId(model).startsWith(family + '-')) {
    return;
  }
  const windows = modelQuotaWindows(quota, model).filter(isWeeklyWindow);
  if (!windows.length || windows.some(isExhaustedQuotaWindow)) {
    return;
  }
  const resetAt = Math.min(...windows.map((bucket) => Date.parse(bucket.reset_time)));
  if (!Number.isFinite(resetAt) || resetAt <= now || resetAt > now + DAY) {
    return;
  }
  return {
    resetAt,
    percentage: Math.round(100 * Math.min(...windows.map((bucket) => bucket.remaining_fraction))),
  };
}

function eligibleBoostQuota(account: CloudAccountView): CloudQuotaData | undefined {
  if (account.status !== 'active' || account.status_reason || account.proxy_enabled === false) {
    return;
  }
  if (getCloudAccountHealthBlockKind(account.health) || account.quota?.is_forbidden) {
    return;
  }
  return account.quota;
}

interface BoostModel {
  model: string;
  resetAt: number;
  percentage: number;
}

function earliestBoostModel(
  quota: CloudQuotaData,
  family: Family,
  now: number,
  activeReset: number | undefined,
): BoostModel | undefined {
  let first: BoostModel | undefined;
  for (const model of Object.keys(quota.models)) {
    const window = weeklyBoostWindow(quota, family, model, now);
    if (!window) {
      continue;
    }
    const eligible =
      activeReset === undefined ? window.percentage > 5 : window.resetAt === activeReset;
    if (eligible && (!first || window.resetAt < first.resetAt)) {
      first = { ...window, model };
    }
  }
  return first;
}

export function weeklyBoostCandidates(
  accounts: readonly CloudAccountView[],
  family: Family,
  now: number,
  active?: WeeklyBoost | null,
) {
  const activeCycles = new Map<string, number>();
  for (const { id, resetAt } of active?.targets ?? []) {
    if (!activeCycles.has(id)) {
      activeCycles.set(id, resetAt);
    }
  }
  const candidates = [];
  for (const account of accounts) {
    const activeReset = activeCycles.get(account.id);
    if (active && activeReset === undefined) {
      continue;
    }
    const quota = eligibleBoostQuota(account);
    if (!quota) {
      continue;
    }
    const first = earliestBoostModel(quota, family, now, activeReset);
    if (first) {
      candidates.push({ id: account.id, label: account.name || account.email, ...first });
    }
  }
  return candidates;
}
