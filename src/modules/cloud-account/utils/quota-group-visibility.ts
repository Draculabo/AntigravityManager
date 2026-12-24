import { pickBy } from 'lodash-es';
import { quotaTokens } from './quota-labels';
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
  isFiveHourWindow,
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

export function isSupportedQuotaDisplayModel(modelId: string): boolean {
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
    model === 'gemini-3.5-flash-lite' ||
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
  const tokens = quotaTokens(metadata);
  const gemini = tokens.includes('gemini');
  const claude = tokens.includes('claude') || tokens.includes('gpt') || tokens.includes('3p');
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

const flagshipNames = new Set(['argon', 'neon', 'carbon']);

function flagshipSlot(id: string) {
  const [provider, version, slot] = normalizeQuotaModelId(id).split('-');
  if (provider !== 'gemini') {
    return undefined;
  }
  if (version === 'pro' && slot === 'orchestrator') {
    return 'carbon';
  }
  return version === '4' && flagshipNames.has(slot) ? slot : undefined;
}

function groupSlot(group: CloudQuotaGroup) {
  const metadata = [group.display_name, ...group.buckets.map((bucket) => bucket.bucket_id)].join(
    ' ',
  );
  return quotaTokens(metadata).find((token) => flagshipNames.has(token));
}

function familyPrefix(label: string) {
  const [provider, version, family] = label
    .toLowerCase()
    .replaceAll('\t', ' ')
    .split(' ')
    .filter(Boolean);
  if (provider !== 'gemini' || !version || !family || family[0] < 'a' || family[0] > 'z') {
    return;
  }
  const parts = version.split('.');
  if (
    parts.length > 2 ||
    parts.some((part) => !part || [...part].some((c) => c < '0' || c > '9'))
  ) {
    return;
  }
  return 'gemini-' + version + '-' + family;
}

function canShareModelQuota(group: CloudQuotaGroup, model: string): boolean {
  if (group.model_ids !== undefined) {
    return true;
  }
  const slot = groupSlot(group);
  if (slot || flagshipSlot(model)) {
    return slot === flagshipSlot(model);
  }
  const dedicatedFamily = getDedicatedQuotaGroupFamilyId(group);
  if (dedicatedFamily) {
    return dedicatedFamily === getQuotaModelFamilyId(model);
  }

  // A newly named Gemini family can appear before Manager's family registry knows it.
  const prefix = familyPrefix(group.display_name);
  if (!prefix) {
    return true;
  }
  const id = normalizeQuotaModelId(model);
  return id === prefix || id.startsWith(`${prefix}-`);
}

export function groupHasListedModel(group: CloudQuotaGroup, ids: ReadonlySet<string>): boolean {
  if (group.model_ids !== undefined) {
    return group.model_ids.some((id) => ids.has(normalizeQuotaModelId(id)));
  }
  const family = groupSlot(group)
    ? 'gemini'
    : quotaFamily(
        [group.display_name, ...group.buckets.map((bucket) => bucket.bucket_id)].join(' '),
      );
  return (
    family == null ||
    [...ids].some((model) => quotaFamily(model) === family && canShareModelQuota(group, model))
  );
}

const SHORT_RESET_MS = 6 * 60 * 60 * 1000;

export function matchesVisibleGroup(group: CloudQuotaGroup, id: string) {
  if (!canShareModelQuota(group, id)) {
    return false;
  }
  if (group.model_ids === undefined && groupSlot(group)) {
    return true;
  }
  return modelQuotaWindows({ models: {}, quota_groups: [group] }, id).length > 0;
}

export function quotaBoundaries(quota: CloudQuotaData | undefined) {
  const inferred = !quota?.quota_groups?.length;
  return [
    ...Object.values(quota?.models ?? {}).flatMap(({ resetTime }) => {
      const reset = Date.parse(resetTime);
      return inferred && Number.isFinite(reset)
        ? [resetTime, new Date(reset - SHORT_RESET_MS).toISOString()]
        : [resetTime];
    }),
    ...(quota?.quota_groups?.flatMap((group) => group.buckets.map((bucket) => bucket.reset_time)) ??
      []),
  ];
}

function getModelRows(
  quota: CloudQuotaData | undefined,
  groups: CloudQuotaGroup[],
  officialModels: ReadonlySet<string>,
  now: number,
): CloudQuotaData['models'] {
  const rows: CloudQuotaData['models'] = {};
  const hasCatalog = quota?.official_model_ids !== undefined;
  for (const [model, info] of eligibleQuotaModelEntries(quota, officialModels)) {
    const applicable = groups
      .filter((group) => canShareModelQuota(group, model))
      .map((group) =>
        group.model_ids === undefined && groupSlot(group)
          ? { ...group, model_ids: [model] }
          : group,
      );
    const windows = modelQuotaWindows({ models: {}, quota_groups: applicable }, model);
    const limit = getFiveHourQuotaLimit(windows, now);
    if (!limit) {
      // Older snapshots can contain only model percentages until the next refresh.
      const remaining = Date.parse(info.resetTime) - now;
      const noSummary = !quota?.quota_groups?.length;
      if (
        (noSummary && (!info.resetTime || (remaining > 0 && remaining <= SHORT_RESET_MS))) ||
        (flagshipSlot(model) && !noSummary && (!info.resetTime || remaining > 0)) ||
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
  for (const family of ['gemini', 'claude', 'argon', 'carbon', 'neon'] as const) {
    const members = eligible.filter(([id]) => (flagshipSlot(id) ?? quotaFamily(id)) === family);
    const label =
      family === 'gemini'
        ? 'Gemini Models'
        : family === 'claude'
          ? 'Claude & GPT Models'
          : 'Gemini 4 ' + family[0].toUpperCase() + family.slice(1);
    if (!members.length) {
      continue;
    }
    const buckets: CloudQuotaBucket[] = [];
    let owners = members;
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
      const short = members.filter(
        ([, info]) =>
          Date.parse(info.resetTime) > now && Date.parse(info.resetTime) <= now + SHORT_RESET_MS,
      );
      const idle = members.filter(([, info]) => !info.resetTime);
      const shortCandidates = short.length ? short : weekly.length ? [] : idle;
      if (!free && shortCandidates.length) {
        const [, low] = shortCandidates.reduce((a, b) =>
          a[1].percentage <= b[1].percentage ? a : b,
        );
        groups.push({
          display_name: label,
          model_ids: shortCandidates.map(([id]) => id),
          buckets: [
            {
              bucket_id: family + '-5h',
              window: '5h',
              remaining_fraction: low.percentage / 100,
              reset_time: low.resetTime,
            },
          ],
        });
      }
      const candidates = weekly.length ? weekly : free ? shortCandidates : [];
      if (!candidates.length) {
        continue;
      }
      const [, balance] = candidates.reduce((a, b) => (a[1].percentage <= b[1].percentage ? a : b));
      owners = candidates.filter(([, info]) => info.resetTime === balance.resetTime);
      buckets.push({
        bucket_id: family + '-weekly',
        window: 'weekly',
        remaining_fraction: balance.percentage / 100,
        reset_time: balance.resetTime,
      });
    }
    groups.push({
      display_name: label,
      model_ids: owners.map(([id]) => id),
      buckets,
    });
  }
  return groups;
}

function inferBucketResetTime(
  group: CloudQuotaGroup,
  bucket: CloudQuotaBucket,
  quota: CloudQuotaData | undefined,
  catalog: ReadonlySet<string>,
  now: number,
): CloudQuotaBucket {
  if (bucket.reset_time || !quota) {
    return bucket;
  }

  const modelIds =
    group.model_ids ?? [...catalog].filter((modelId) => matchesVisibleGroup(group, modelId));
  const modelResets = modelIds
    .map((modelId) => {
      const normalizedId = normalizeQuotaModelId(modelId);
      const entry = Object.entries(quota.models).find(
        ([id]) => normalizeQuotaModelId(id) === normalizedId,
      );
      return entry?.[1].resetTime;
    })
    .filter((resetTime): resetTime is string => {
      if (!resetTime) {
        return false;
      }
      const timestamp = Date.parse(resetTime);
      return Number.isFinite(timestamp) && timestamp > now;
    })
    .sort((left, right) => Date.parse(left) - Date.parse(right));

  const resetTime = modelResets[0];
  return resetTime ? { ...bucket, reset_time: resetTime } : bucket;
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
        .map((bucket) => {
          if (tier === 'enterprise') {
            return { ...bucket, remaining_fraction: 1, reset_time: '' };
          }
          return inferBucketResetTime(group, bucket, quota, catalog, now);
        }),
    }))
    .filter((group) => group.buckets.length > 0);
}

function summaryKey(group: CloudQuotaGroup, bucket: CloudQuotaBucket) {
  const family = groupSlot(group) ?? quotaFamily(group.display_name);
  if (!family || (!isWeeklyQuotaBucket(bucket) && !isFiveHourWindow(bucket))) {
    return;
  }
  const scope = group.model_ids ? [...group.model_ids].sort() : family;
  return JSON.stringify([family, scope, isWeeklyQuotaBucket(bucket)]);
}

// Keep the original buckets for reset evidence and cycle accounting. Only combine
// equivalent display windows, never a dedicated slot with its provider.
function summarizeWindows(groups: CloudQuotaGroup[], now: number) {
  const minima = new Map<string, CloudQuotaBucket>();
  for (const group of groups) {
    for (const bucket of group.buckets) {
      const id = summaryKey(group, bucket);
      if (!id) {
        continue;
      }
      const previous = minima.get(id);
      if (
        !previous ||
        bucket.remaining_fraction < previous.remaining_fraction ||
        (bucket.remaining_fraction === previous.remaining_fraction &&
          isWeeklyDisplayExhausted(bucket, now) &&
          Date.parse(bucket.reset_time) > Date.parse(previous.reset_time))
      ) {
        minima.set(id, bucket);
      }
    }
  }
  return groups
    .map((group) => ({
      ...group,
      buckets: group.buckets.filter((bucket) => {
        const id = summaryKey(group, bucket);
        return !id || minima.get(id) === bucket;
      }),
    }))
    .filter((group) => group.buckets.length > 0);
}

export function quotaModelCatalog(ids: readonly string[] | undefined) {
  return new Set(ids?.filter(isSupportedQuotaDisplayModel).map(normalizeQuotaModelId));
}

/** Keep original keys for visibility preferences. An absent catalog permits legacy snapshots. */
export function eligibleQuotaModelEntries(
  quota: Pick<CloudQuotaData, 'models' | 'official_model_ids'> | undefined,
  catalog: ReadonlySet<string> = quotaModelCatalog(quota?.official_model_ids),
) {
  return Object.entries(quota?.models ?? {}).filter(
    ([id]) =>
      isSupportedQuotaDisplayModel(id) &&
      (quota?.official_model_ids === undefined || catalog.has(normalizeQuotaModelId(id))),
  );
}

export function accountQuotaSources(quota: CloudQuotaData | undefined, now: number) {
  const officialModels = quotaModelCatalog(quota?.official_model_ids);
  const tierGroups = normalizeTierGroups(quota, officialModels, now);
  const accountGroups = tierGroups.filter(
    (group) =>
      quota?.official_model_ids === undefined || groupHasListedModel(group, officialModels),
  );
  return { accountGroups, officialModels };
}

/** Filters a view only; quota snapshots and account selection must retain the original data. */
export function getVisibleAccountQuota(
  quota: CloudQuotaData | undefined,
  modelVisibility: Record<string, boolean>,
  visibility: QuotaGroupVisibility,
  now = Date.now(),
) {
  const { accountGroups, officialModels } = accountQuotaSources(quota, now);
  const groups = visibleQuotaGroups(accountGroups, visibility);
  const listed = [
    ...(quota?.official_model_ids === undefined
      ? Object.keys(quota?.models ?? {}).filter(isSupportedQuotaDisplayModel)
      : officialModels),
  ];
  const presentationGroups = summarizeWindows(groups, now).map((group) => {
    const supported = listed.filter((id) => matchesVisibleGroup(group, id));
    const slot = groupSlot(group);
    const display_name =
      slot && !group.display_name.toLowerCase().includes('gemini')
        ? 'Gemini 4 ' + slot[0].toUpperCase() + slot.slice(1)
        : group.display_name;
    return { ...group, display_name, supported };
  });
  const cycleGroups = accountGroups.flatMap((group): CloudQuotaGroup[] => {
    if (group.model_ids !== undefined) {
      return [
        {
          ...group,
          model_ids: group.model_ids.filter(
            (id) =>
              quota?.official_model_ids === undefined ||
              officialModels.has(normalizeQuotaModelId(id)),
          ),
        },
      ];
    }
    return group.buckets.filter(isWeeklyQuotaBucket).flatMap((bucket) => {
      const reset = Date.parse(bucket.reset_time);
      if (!(reset > now)) {
        return [];
      }
      const members = Object.entries(quota?.models ?? {})
        .filter(
          ([id, info]) =>
            isSupportedQuotaDisplayModel(id) &&
            (quota?.official_model_ids === undefined ||
              officialModels.has(normalizeQuotaModelId(id))) &&
            Date.parse(info.resetTime) === reset &&
            matchesVisibleGroup(group, id) &&
            !accountGroups.some(
              (other) =>
                other !== group &&
                other.buckets.some(isWeeklyQuotaBucket) &&
                matchesVisibleGroup(other, id),
            ),
        )
        .map(([id]) => id);
      return members.length ? [{ ...group, buckets: [bucket], model_ids: members }] : [];
    });
  });
  const inferred =
    !quota?.quota_groups?.length && quota?.subscription_tier?.trim().toLowerCase() !== 'enterprise';
  const windowedModels = getModelRows(quota, inferred ? [] : accountGroups, officialModels, now);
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
  const weeklyItems = selectWeeklyQuotaItems(presentationGroups).map((item) => ({
    supported: presentationGroups.find((group) => group.buckets.includes(item.bucket))?.supported,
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
    groups: presentationGroups,
    cycleGroups,
    estimatedCycles:
      cycleGroups.length > 0 &&
      (inferred ||
        accountGroups.some(
          (group) => group.model_ids === undefined && group.buckets.some(isWeeklyQuotaBucket),
        )),
    accountGroups,
    weeklyItems,
    fiveHourHidden:
      quota?.subscription_tier?.trim().toLowerCase() === 'free' ||
      (hadFiveHourQuota && Object.keys(models).length === 0 && !hasFiveHourGroups),
    weeklyHidden: selectWeeklyQuotaItems(accountGroups).length > 0 && weeklyItems.length === 0,
  };
}
