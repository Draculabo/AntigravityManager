import { pickBy } from 'lodash-es';
import { z } from 'zod';
import type {
  CloudQuotaBucket,
  CloudQuotaData,
  CloudQuotaGroup,
} from '@/modules/cloud-account/types';
import {
  getQuotaModelFamilyId,
  getVisibleQuotaModelsForPresentation,
} from './quota-model-families';
import {
  getDedicatedQuotaGroupFamilyId,
  isWeeklyQuotaBucket,
  selectWeeklyQuotaItems,
} from './quota-groups';
import { normalizeQuotaModelId } from './quota-group-model-membership';
import {
  getFiveHourQuotaLimit,
  getFiveHourQuotaPercentage,
  getQuotaWindowPercentage,
  isWeeklyDisplayExhausted,
  modelQuotaWindows,
} from './quota-windows';

const familyVisibilitySchema = z.strictObject({ gemini: z.boolean(), claude: z.boolean() });
const visibilitySchema = z.strictObject({
  fiveHour: familyVisibilitySchema,
  weekly: familyVisibilitySchema,
});
export type QuotaGroupVisibility = z.infer<typeof visibilitySchema>;
export const DEFAULT_QUOTA_GROUP_VISIBILITY: QuotaGroupVisibility = {
  fiveHour: { gemini: true, claude: true },
  weekly: { gemini: true, claude: true },
};
const STORAGE_KEY = 'accounts_quota_group_visibility';
type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

function isSupportedQuotaDisplayModel(modelId: string): boolean {
  const model = normalizeQuotaModelId(modelId);
  return !(
    model.includes('-disabled') ||
    model.endsWith('_disabled') ||
    model.startsWith('chat_') ||
    model.startsWith('tab_') ||
    model.includes('internal') ||
    model.includes('-exp') ||
    model.endsWith('-agent') ||
    model === 'gemini-3-flash' ||
    model === 'gemini-flash-worker-agy' ||
    model.includes('2.5') ||
    model.includes('2-5') ||
    model.includes('3.5-flash-low') ||
    model.includes('3.5-flash-extra-low') ||
    model.includes('3.6-flash') ||
    model.includes('3.7-flash')
  );
}

export function readQuotaGroupVisibility(storage: () => PreferenceStorage): QuotaGroupVisibility {
  try {
    const value = storage().getItem(STORAGE_KEY);
    const parsed = visibilitySchema.safeParse(value === null ? null : JSON.parse(value));
    return parsed.success ? parsed.data : DEFAULT_QUOTA_GROUP_VISIBILITY;
  } catch {
    return DEFAULT_QUOTA_GROUP_VISIBILITY;
  }
}

export function saveQuotaGroupVisibility(
  storage: () => PreferenceStorage,
  value: QuotaGroupVisibility,
): void {
  try {
    storage().setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Display preferences remain usable when browser storage is unavailable.
  }
}

function quotaFamily(metadata: string): 'gemini' | 'claude' | null | undefined {
  const gemini = /gemini/i.test(metadata);
  const claude = /claude|(?:^|[^a-z0-9])(?:gpt|3p)(?:[^a-z0-9]|$)/i.test(metadata);
  // Unclassified or shared limits stay visible rather than hiding unrelated quota.
  if (gemini && claude) {
    return null;
  }
  if (!gemini && !claude) {
    return undefined;
  }
  return gemini ? 'gemini' : 'claude';
}

function visibleQuotaGroups(
  groups: CloudQuotaGroup[],
  visibility: QuotaGroupVisibility,
): CloudQuotaGroup[] {
  return groups
    .map((group) => ({
      ...group,
      buckets: group.buckets.filter((bucket) => {
        const bucketFamily = quotaFamily(
          [bucket.bucket_id, bucket.display_name, bucket.description].join(' '),
        );
        const family =
          bucketFamily === undefined
            ? quotaFamily([group.display_name, group.description].join(' '))
            : bucketFamily;
        const window = isWeeklyQuotaBucket(bucket) ? 'weekly' : 'fiveHour';
        return family == null || visibility[window][family];
      }),
    }))
    .filter((group) => group.buckets.length > 0);
}

export function getDetailedQuotaLimit(
  bucket: CloudQuotaBucket,
  group: CloudQuotaGroup,
  sourceGroups: readonly CloudQuotaGroup[] | undefined,
  now: number,
): CloudQuotaBucket {
  // Visibility filters preserve bucket references even when two groups share a label.
  const source = sourceGroups?.find((candidate) => candidate.buckets.includes(bucket));
  // Group bars retain their own balance until weekly exhaustion prevents use.
  const weekly = (source ?? group).buckets.filter((item) => isWeeklyDisplayExhausted(item, now));
  return getFiveHourQuotaLimit([bucket, ...weekly], now) ?? bucket;
}

function canShareModelQuota(group: CloudQuotaGroup, model: string): boolean {
  if (group.model_ids !== undefined) {
    return true;
  }
  const dedicatedFamily = getDedicatedQuotaGroupFamilyId(group);
  if (dedicatedFamily) {
    return dedicatedFamily === getQuotaModelFamilyId(model);
  }

  // A newly named Gemini family can appear before Manager's family registry knows it.
  const versionedFamily = /^gemini\s+(\d+(?:\.\d+)?)\s+([a-z][a-z0-9-]*)\b/i.exec(
    group.display_name.trim(),
  );
  if (!versionedFamily) {
    return true;
  }
  const prefix = `gemini-${versionedFamily[1]}-${versionedFamily[2].toLowerCase()}`;
  const id = normalizeQuotaModelId(model);
  return id === prefix || id.startsWith(`${prefix}-`);
}

function groupHasListedModel(group: CloudQuotaGroup, ids: ReadonlySet<string>): boolean {
  if (group.model_ids !== undefined) {
    return group.model_ids.some((id) => ids.has(normalizeQuotaModelId(id)));
  }
  const family = quotaFamily(
    [group.display_name, ...group.buckets.map((bucket) => bucket.bucket_id)].join(' '),
  );
  return (
    family == null ||
    [...ids].some((model) => quotaFamily(model) === family && canShareModelQuota(group, model))
  );
}

const SHORT_RESET_MS = 6 * 60 * 60 * 1000;

function getModelRows(
  quota: CloudQuotaData | undefined,
  groups: CloudQuotaGroup[],
  officialModels: ReadonlySet<string>,
  now: number,
): CloudQuotaData['models'] {
  const rows: CloudQuotaData['models'] = {};
  const hasCatalog = quota?.official_model_ids !== undefined;
  for (const [model, info] of Object.entries(quota?.models ?? {})) {
    if (!isSupportedQuotaDisplayModel(model)) {
      continue;
    }
    if (hasCatalog && !officialModels.has(normalizeQuotaModelId(model))) {
      continue;
    }
    const applicable = groups.filter((group) => canShareModelQuota(group, model));
    const windows = modelQuotaWindows({ models: {}, quota_groups: applicable }, model);
    const limit = getFiveHourQuotaLimit(windows, now);
    if (!limit) {
      // Older snapshots can contain only model percentages until the next refresh.
      const remaining = Date.parse(info.resetTime) - now;
      const noSummary = !quota?.quota_groups?.length;
      if (
        (noSummary && remaining > 0 && remaining <= SHORT_RESET_MS) ||
        (!hasCatalog && (!noSummary || !Number.isFinite(remaining)))
      ) {
        rows[model] = info;
      }
      continue;
    }
    const percentage = getFiveHourQuotaPercentage(limit, now);
    rows[model] =
      Date.parse(info.resetTime) > now && info.percentage < percentage
        ? info
        : { ...info, percentage, resetTime: limit.reset_time };
  }
  return rows;
}

function fallbackGroups(
  quota: CloudQuotaData,
  catalog: ReadonlySet<string>,
  now: number,
): CloudQuotaGroup[] {
  const enterprise = quota.subscription_tier?.trim().toLowerCase() === 'enterprise';
  const free = quota.subscription_tier?.trim().toLowerCase() === 'free';
  const groups: CloudQuotaGroup[] = [];
  const eligible = Object.entries(quota.models).filter(
    ([id]) =>
      isSupportedQuotaDisplayModel(id) &&
      (quota.official_model_ids === undefined || catalog.has(normalizeQuotaModelId(id))),
  );
  for (const family of ['gemini', 'claude'] as const) {
    const members = eligible.filter(([id]) => quotaFamily(id) === family);
    if (!members.length) {
      continue;
    }
    const buckets: CloudQuotaBucket[] = [];
    if (enterprise) {
      for (const window of ['5h', 'weekly']) {
        buckets.push({
          bucket_id: family + '-' + window,
          window,
          remaining_fraction: 1,
          reset_time: '',
        });
      }
    } else {
      // Without provider windows, resets beyond six hours indicate a weekly balance.
      const weekly = members.filter(
        ([, info]) => Date.parse(info.resetTime) > now + SHORT_RESET_MS,
      );
      const candidates = weekly.length
        ? weekly
        : free
          ? members.filter(([, info]) => !info.resetTime || Date.parse(info.resetTime) > now)
          : [];
      if (!candidates.length) {
        continue;
      }
      const [, balance] = candidates.reduce((a, b) => (a[1].percentage <= b[1].percentage ? a : b));
      buckets.push({
        bucket_id: family + '-weekly',
        window: 'weekly',
        remaining_fraction: balance.percentage / 100,
        reset_time: balance.resetTime,
      });
    }
    groups.push({
      display_name: family === 'gemini' ? 'Gemini Models' : 'Claude & GPT Models',
      model_ids: members.map(([id]) => id),
      buckets,
    });
  }
  return groups;
}

function normalizeTierGroups(
  quota: CloudQuotaData | undefined,
  catalog: ReadonlySet<string>,
  now: number,
): CloudQuotaGroup[] {
  const tier = quota?.subscription_tier?.trim().toLowerCase();
  if (
    quota &&
    (!quota.quota_groups?.length || (tier === 'enterprise' && Object.keys(quota.models).length))
  ) {
    return fallbackGroups(quota, catalog, now);
  }
  return (quota?.quota_groups ?? [])
    .map((group) => ({
      ...group,
      buckets: group.buckets
        .filter((bucket) => tier !== 'free' || isWeeklyQuotaBucket(bucket))
        .map((bucket) =>
          tier === 'enterprise' ? { ...bucket, remaining_fraction: 1, reset_time: '' } : bucket,
        ),
    }))
    .filter((group) => group.buckets.length > 0);
}

/** Filters a view only; quota snapshots and account selection must retain the original data. */
export function getVisibleAccountQuota(
  quota: CloudQuotaData | undefined,
  modelVisibility: Record<string, boolean>,
  visibility: QuotaGroupVisibility,
  now = Date.now(),
) {
  const officialModels = new Set(
    quota?.official_model_ids?.filter(isSupportedQuotaDisplayModel).map(normalizeQuotaModelId),
  );
  const tierGroups = normalizeTierGroups(quota, officialModels, now);
  const accountGroups = tierGroups.filter(
    (group) =>
      quota?.official_model_ids === undefined || groupHasListedModel(group, officialModels),
  );
  const groups = visibleQuotaGroups(accountGroups, visibility);
  const windowedModels = getModelRows(quota, accountGroups, officialModels, now);
  const displayModels =
    quota?.subscription_tier?.trim().toLowerCase() === 'free'
      ? {}
      : quota?.subscription_tier?.trim().toLowerCase() === 'enterprise'
        ? Object.fromEntries(
            Object.entries(windowedModels).map(([model, info]) => [
              model,
              { ...info, percentage: 100, resetTime: '' },
            ]),
          )
        : windowedModels;
  const originalModels = getVisibleQuotaModelsForPresentation(displayModels, modelVisibility);
  const models = pickBy(originalModels, (_info, model) => {
    const family = quotaFamily(model);
    return family == null || visibility.fiveHour[family];
  });
  const providerModels = pickBy(displayModels, (_info, model) => {
    const family = quotaFamily(model);
    return modelVisibility[model] !== false && (family == null || visibility.fiveHour[family]);
  });
  const weeklyItems = selectWeeklyQuotaItems(groups).map((item) => ({
    ...item,
    percentage: getQuotaWindowPercentage(item.bucket),
  }));
  const hasFiveHourGroups = groups.some((group) =>
    group.buckets.some((bucket) => !isWeeklyQuotaBucket(bucket)),
  );
  const hadFiveHourQuota =
    Object.keys(originalModels).length > 0 ||
    accountGroups.some((group) => group.buckets.some((bucket) => !isWeeklyQuotaBucket(bucket)));
  return {
    models,
    providerModels,
    groups,
    accountGroups,
    weeklyItems,
    fiveHourHidden:
      quota?.subscription_tier?.trim().toLowerCase() === 'free' ||
      (hadFiveHourQuota && Object.keys(models).length === 0 && !hasFiveHourGroups),
    weeklyHidden: selectWeeklyQuotaItems(accountGroups).length > 0 && weeklyItems.length === 0,
  };
}
