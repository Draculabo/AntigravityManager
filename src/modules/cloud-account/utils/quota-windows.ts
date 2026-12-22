import type { CloudQuotaBucket, CloudQuotaData, CloudQuotaGroup } from '../types';
import { mergeSubscriptionState } from './subscription-tier';
import { quotaTokens } from './quota-labels';
import {
  getQuotaGroupModelMembership,
  normalizeQuotaModelId,
} from './quota-group-model-membership';

type WindowKind = 'weekly' | '5h';

const windowAliases = new Map<string, WindowKind>([
  ['week', 'weekly'],
  ['weekly', 'weekly'],
  ['7d', 'weekly'],
  ['5h', '5h'],
  ['5hour', '5h'],
  ['5hours', '5h'],
  ['fivehour', '5h'],
  ['fivehours', '5h'],
]);

function windowFromLabel(label: string): WindowKind | undefined {
  const words = quotaTokens(label);
  let window: WindowKind | undefined;
  for (const [index, word] of words.entries()) {
    const candidate =
      word === '5' || word === 'five'
        ? windowAliases.get(word + (words[index + 1] ?? ''))
        : windowAliases.get(word);
    if (!candidate) {
      continue;
    }
    if (window && candidate !== window) {
      return undefined;
    }
    window = candidate;
  }
  return window;
}

function quotaWindow(bucket: CloudQuotaBucket): WindowKind | undefined {
  return windowFromLabel(bucket.window) ?? windowFromLabel(bucket.bucket_id);
}

export function isWeeklyWindow(bucket: CloudQuotaBucket): boolean {
  return quotaWindow(bucket) === 'weekly';
}

export function isFiveHourWindow(bucket: CloudQuotaBucket): boolean {
  return quotaWindow(bucket) === '5h';
}

function validFraction(bucket: CloudQuotaBucket): boolean {
  return (
    Number.isFinite(bucket.remaining_fraction) &&
    bucket.remaining_fraction >= 0 &&
    bucket.remaining_fraction <= 1
  );
}

export function isExhaustedQuotaWindow(bucket: CloudQuotaBucket): boolean {
  return validFraction(bucket) && bucket.remaining_fraction <= (isWeeklyWindow(bucket) ? 0.001 : 0);
}

/** Account cards use this estimate for a near-empty weekly window. */
const WEEKLY_LOW_BALANCE_FRACTION = 0.015;

export function isWeeklyDisplayExhausted(bucket: CloudQuotaBucket, now: number): boolean {
  return (
    isWeeklyWindow(bucket) &&
    bucket.remaining_fraction <= WEEKLY_LOW_BALANCE_FRACTION &&
    Date.parse(bucket.reset_time) > now
  );
}

export function getFiveHourQuotaPercentage(bucket: CloudQuotaBucket, now: number): number {
  if (isWeeklyDisplayExhausted(bucket, now)) {
    return 0;
  }
  return getQuotaWindowPercentage(bucket);
}

export function getFiveHourQuotaLimit(
  windows: CloudQuotaBucket[],
  now: number,
): CloudQuotaBucket | undefined {
  const fiveHour = windows.filter((bucket) => isFiveHourWindow(bucket) && validFraction(bucket));
  if (fiveHour.length === 0) {
    return undefined;
  }
  const weekly = windows.filter(
    (bucket) =>
      isWeeklyWindow(bucket) && validFraction(bucket) && Date.parse(bucket.reset_time) > now,
  );
  return [...fiveHour, ...weekly].reduce((limit, bucket) => {
    const remaining = getFiveHourQuotaPercentage(bucket, now);
    const limitRemaining = getFiveHourQuotaPercentage(limit, now);
    if (
      remaining < limitRemaining ||
      (remaining === 0 &&
        limitRemaining === 0 &&
        Date.parse(bucket.reset_time) > Date.parse(limit.reset_time))
    ) {
      return bucket;
    }
    return limit;
  });
}

export function getQuotaWindowPercentage(bucket: CloudQuotaBucket): number {
  const percentage = Math.round(bucket.remaining_fraction * 10_000) / 100;
  return bucket.remaining_fraction > 0 ? Math.max(0.01, percentage) : percentage;
}

function matchesGroup(group: CloudQuotaGroup, model: string): boolean {
  const target = normalizeQuotaModelId(model);
  const membership = getQuotaGroupModelMembership(group, target);
  if (membership === 'authoritative') {
    return true;
  }
  if (membership === 'unknown') {
    return false;
  }
  const label = `${group.display_name} ${group.description ?? ''}`.toLowerCase();
  // The existing summary has no model membership IDs. Keep this explicit legacy
  // matcher separate from authoritative group and model membership.
  if (label.includes(target)) {
    return true;
  }
  if (label.includes('claude')) {
    if (label.includes('gpt')) {
      return target.startsWith('claude-') || target.startsWith('gpt-');
    }
    const family = ['sonnet', 'opus', 'haiku'].find((name) => label.includes(name));
    return target.startsWith(family ? `claude-${family}` : 'claude-');
  }
  if (label.includes('gpt')) {
    return target.startsWith('gpt-');
  }
  if (label.includes('gemini')) {
    const family = ['flash', 'pro'].find((name) => label.includes(name));
    return target.startsWith('gemini-') && (!family || target.includes(family));
  }
  return (
    quotaTokens(`${label} ${group.buckets.map((bucket) => bucket.bucket_id).join(' ')}`).includes(
      '3p',
    ) &&
    (target.startsWith('claude-') || target.startsWith('gpt-'))
  );
}

export function modelQuotaWindows(
  quota: CloudQuotaData | undefined,
  model: string,
  _effort?: string,
): CloudQuotaBucket[] {
  return (quota?.quota_groups ?? [])
    .filter((group) => matchesGroup(group, model))
    .flatMap((group) => group.buckets.filter(validFraction));
}

export function latestExhaustedWindowReset(
  quota: CloudQuotaData | undefined,
  model: string,
): string | undefined {
  return modelQuotaWindows(quota, model)
    .filter(isExhaustedQuotaWindow)
    .filter((bucket) => Number.isFinite(Date.parse(bucket.reset_time)))
    .sort((a, b) => Date.parse(b.reset_time) - Date.parse(a.reset_time))[0]?.reset_time;
}

export function quotaWindowWaitSeconds(
  quota: CloudQuotaData | undefined,
  model: string,
  now = Date.now(),
): number {
  const reset = latestExhaustedWindowReset(quota, model);
  return reset ? Math.max(0, Math.ceil((Date.parse(reset) - now) / 1000)) : 0;
}

function bucketKey(bucket: CloudQuotaBucket): string {
  const window = bucket.window.trim().toLowerCase();
  const canonical = windowAliases.get(window) ?? window;
  return JSON.stringify([bucket.bucket_id, canonical]);
}

export function isSameQuotaWindow(left: CloudQuotaBucket, right: CloudQuotaBucket): boolean {
  return bucketKey(left) === bucketKey(right);
}

function isCurrentWindowObservation(
  previous: CloudQuotaBucket,
  candidate: CloudQuotaBucket,
  now = Date.now(),
): boolean {
  return (
    validFraction(candidate) &&
    Date.parse(candidate.reset_time) > now &&
    (previous.observed_at === undefined ||
      (candidate.observed_at !== undefined && candidate.observed_at >= previous.observed_at))
  );
}

function shouldRetainWindow(
  bucket: CloudQuotaBucket,
  incoming: CloudQuotaGroup | undefined,
  now: number,
): boolean {
  const reset = Date.parse(bucket.reset_time);
  // Keep expired depletion as a probe requirement, without inventing its next cycle.
  if (!Number.isFinite(reset) || reset > now || isExhaustedQuotaWindow(bucket)) {
    return true;
  }
  const observed = bucket.observed_at;
  if (observed === undefined || !incoming) {
    return false;
  }
  for (const candidate of incoming.buckets) {
    if (!isSameQuotaWindow(candidate, bucket) || candidate.observed_at === undefined) {
      continue;
    }
    if (Date.parse(candidate.reset_time) <= now && candidate.observed_at < observed) {
      return true;
    }
  }
  return false;
}

function supersedesWindow(
  previous: CloudQuotaBucket,
  candidate: CloudQuotaBucket,
  now: number,
): boolean {
  if (!isSameQuotaWindow(candidate, previous)) {
    return false;
  }
  // An idle window can report full capacity without starting another reset timer.
  // Only a post-reset observation can replace depletion from the previous cycle.
  const reset = Date.parse(previous.reset_time);
  if (
    isExhaustedQuotaWindow(previous) &&
    candidate.bucket_id.trim() &&
    candidate.window.trim() &&
    candidate.remaining_fraction === 1 &&
    candidate.reset_time === '' &&
    candidate.observed_at !== undefined &&
    candidate.observed_at >= reset &&
    candidate.observed_at <= now &&
    (previous.observed_at === undefined || candidate.observed_at > previous.observed_at)
  ) {
    return true;
  }
  // A local clock rollback must not hide a newly reported hard restriction.
  const newlyExhausted = isExhaustedQuotaWindow(candidate) && !isExhaustedQuotaWindow(previous);
  return isCurrentWindowObservation(previous, candidate, now) || newlyExhausted;
}

/** Missing summary fields are not observations of recovery. Existing payload shape is retained. */
export function mergeQuotaWindows(
  previous: CloudQuotaData | undefined,
  next: CloudQuotaData,
  now = Date.now(),
): CloudQuotaData {
  const reconciled = { ...next, ...mergeSubscriptionState(previous, next) };
  if (!previous?.quota_groups?.length) {
    return reconciled;
  }
  const groups = structuredClone(next.quota_groups ?? []);
  for (const oldGroup of previous.quota_groups) {
    const matching = groups.find((group) => group.display_name === oldGroup.display_name);
    const retained = oldGroup.buckets.filter((bucket) => shouldRetainWindow(bucket, matching, now));
    if (!matching) {
      if (retained.length) {
        groups.push({ ...oldGroup, buckets: structuredClone(retained) });
      }
      continue;
    }
    for (const bucket of retained) {
      if (!matching.buckets.some((candidate) => supersedesWindow(bucket, candidate, now))) {
        matching.buckets = matching.buckets.filter(
          (candidate) => bucketKey(candidate) !== bucketKey(bucket),
        );
        matching.buckets.push(structuredClone(bucket));
      }
    }
  }
  return { ...reconciled, quota_groups: groups };
}

/** Only explicitly refreshed windows can release protection previously learned from the summary. */
export function hasFreshQuotaWindows(
  previous: CloudQuotaData | undefined,
  next: CloudQuotaData,
  model: string,
  now = Date.now(),
  _effort?: string,
): boolean {
  const oldGroups = (previous?.quota_groups ?? []).filter((group) => matchesGroup(group, model));
  return oldGroups.every((oldGroup) => {
    const fresh = next.quota_groups?.find((group) => group.display_name === oldGroup.display_name);
    return oldGroup.buckets.every(
      (bucket) =>
        Boolean(bucket.bucket_id.trim() && bucket.window.trim()) &&
        fresh?.buckets.some(
          (candidate) =>
            isSameQuotaWindow(candidate, bucket) &&
            isCurrentWindowObservation(bucket, candidate, now),
        ),
    );
  });
}
