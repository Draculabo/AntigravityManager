import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import { getAccountTierKey } from '@/modules/cloud-account/utils/account-tier-filter';
import { getCloudAccountHealthBlockKind } from '@/modules/cloud-account/utils/accountValidationStatus';
import {
  collectQuotaGroupBucketPercentages,
  isWeeklyQuotaBucket,
  selectWeeklyQuotaItems,
} from '@/modules/cloud-account/utils/quota-groups';
import { isFiveHourWindow } from '@/modules/cloud-account/utils/quota-windows';
import { quotaTokens } from '@/modules/cloud-account/utils/quota-labels';
import { normalizeQuotaModelId } from '@/modules/cloud-account/utils/quota-group-model-membership';
import {
  eligibleQuotaModelEntries,
  groupHasListedModel,
  quotaModelCatalog,
} from './quota-group-visibility';
import {
  CloudSwitchTargetSchema,
  type CloudSwitchTarget,
} from '@/shared/platform/antigravityAppTarget';

type RecommendationFamily = 'gemini' | 'claude';
type AccountQuota = NonNullable<CloudAccountView['quota']>;

interface RecommendationBalance {
  source: 'five-hour-pool' | 'model';
  percentage: number;
}

interface ManualAccountRecommendation {
  kind: 'recommended';
  family: RecommendationFamily;
  balance: RecommendationBalance;
  targets: CloudSwitchTarget[];
}

interface WeeklyRecommendationLimit {
  kind: 'weekly-cutoff';
  family: RecommendationFamily;
  percentage: number;
  threshold: number;
  observedAt?: number;
}

export type ManualAccountRecommendationEvidence =
  | ManualAccountRecommendation
  | WeeklyRecommendationLimit;

export type ManualAccountRecommendations = ReadonlyMap<
  string,
  readonly ManualAccountRecommendationEvidence[]
>;

interface RankedAccount {
  account: CloudAccountView;
  balance: RecommendationBalance;
  score: number;
}

const WEEKLY_MINIMUM_PERCENTAGE = 5;
const PAID_SCORE_BONUS = 1000;
const QUOTA_TOKENS = { gemini: ['gemini'], claude: ['claude', 'gpt', '3p'] } as const;
const PREFERRED_MODELS = {
  pro: ['gemini-3.1-pro-high', 'gemini-3.1-pro', 'gemini-3.1-pro-low'],
  flash: [
    'gemini-3.8-flash-high',
    'gemini-3.8-flash',
    'gemini-3.8-flash-medium',
    'gemini-3.8-flash-low',
    'gemini-3.8-flash-tiered',
    'gemini-3.1-flash-lite',
  ],
  claude: [
    'claude-opus-5-5-high',
    'claude-sonnet-5-5-high',
    'claude-sonnet-4-6',
    'claude-opus-4-6-thinking',
  ],
} as const;
function modelMatchesKind(id: string, kind: keyof typeof PREFERRED_MODELS): boolean {
  const normalized = id.toLowerCase();
  const tokens = new Set(quotaTokens(id));
  switch (kind) {
    case 'pro':
      return (
        normalized.startsWith('gemini-') &&
        tokens.has('pro') &&
        !tokens.has('image') &&
        !tokens.has('flash')
      );
    case 'flash':
      return normalized.startsWith('gemini-') && tokens.has('flash') && !tokens.has('image');
    case 'claude':
      return ['claude', 'opus', 'sonnet', 'haiku'].some((token) => tokens.has(token));
  }
}

function findModelPercentage(
  models: ReadonlyMap<string, number>,
  kind: keyof typeof PREFERRED_MODELS,
): number | undefined {
  for (const id of PREFERRED_MODELS[kind]) {
    const percentage = models.get(id);
    if (percentage !== undefined) {
      return percentage;
    }
  }

  return Array.from(models).find(([id]) => modelMatchesKind(id, kind))?.[1];
}

function getRecommendationQuota(
  quota: AccountQuota,
  models: ReadonlyMap<string, number>,
  family: RecommendationFamily,
): RecommendationBalance | WeeklyRecommendationLimit | undefined {
  if (
    family === 'claude' &&
    !Array.from(models.keys()).some((id) => {
      const token = quotaTokens(id)[0];
      return token === 'claude' || token === 'gpt';
    })
  ) {
    return undefined;
  }

  const tokens = QUOTA_TOKENS[family];
  const [weekly] = selectWeeklyQuotaItems(quota.quota_groups, tokens);
  if (weekly && weekly.percentage <= WEEKLY_MINIMUM_PERCENTAGE) {
    return {
      kind: 'weekly-cutoff',
      family,
      percentage: weekly.percentage,
      threshold: WEEKLY_MINIMUM_PERCENTAGE,
      observedAt: weekly.bucket.observed_at,
    };
  }

  const fiveHourGroups = quota.quota_groups?.map((group) => ({
    ...group,
    buckets: group.buckets.filter(
      (bucket) => !isWeeklyQuotaBucket(bucket) && isFiveHourWindow(bucket),
    ),
  }));
  const [groupPercentage] = collectQuotaGroupBucketPercentages(fiveHourGroups, tokens);
  if (groupPercentage !== undefined) {
    return { source: 'five-hour-pool', percentage: groupPercentage };
  }

  const modelPercentage =
    family === 'gemini'
      ? (findModelPercentage(models, 'pro') ?? findModelPercentage(models, 'flash'))
      : findModelPercentage(models, 'claude');
  return modelPercentage === undefined
    ? undefined
    : { source: 'model', percentage: modelPercentage };
}

function isCurrentForTarget(account: CloudAccountView, target: CloudSwitchTarget): boolean {
  switch (target) {
    case 'classic':
      return (
        account.is_active_classic ??
        (account.is_active_ide === undefined &&
          account.is_active_agy === undefined &&
          account.is_active === true)
      );
    case 'ide':
      return account.is_active_ide === true;
    case 'acp':
      return account.is_active_acp === true;
    case 'agy':
      return account.is_active_agy === true;
  }
}

export function getManualAccountRecommendations(
  accounts: readonly CloudAccountView[],
): ManualAccountRecommendations {
  const rankings: Record<RecommendationFamily, RankedAccount[]> = { gemini: [], claude: [] };
  const recommendations = new Map<string, ManualAccountRecommendationEvidence[]>();

  for (const account of accounts) {
    const quota = account.quota;
    if (
      account.status !== 'active' ||
      account.status_reason ||
      getCloudAccountHealthBlockKind(account.health) ||
      !quota ||
      quota.is_forbidden
    ) {
      continue;
    }

    const tier = getAccountTierKey(account);
    const tierScore = ['plus', 'pro', 'enterprise', 'ultra'].includes(tier ?? '')
      ? PAID_SCORE_BONUS
      : 0;
    const catalog = quotaModelCatalog(quota.official_model_ids);
    const models = new Map(
      eligibleQuotaModelEntries(quota, catalog)
        .map(([id, model]) => [normalizeQuotaModelId(id), model.percentage] as const)
        .filter(([id]) => !quotaTokens(id).includes('disabled')),
    );
    const eligibleQuota = {
      ...quota,
      quota_groups: quota.quota_groups?.filter((group) =>
        quota.official_model_ids === undefined
          ? group.model_ids === undefined || quotaModelCatalog(group.model_ids).size > 0
          : groupHasListedModel(group, catalog),
      ),
    };
    for (const family of ['gemini', 'claude'] as const) {
      const quotaEvidence = getRecommendationQuota(eligibleQuota, models, family);
      if (!quotaEvidence) {
        continue;
      }
      if ('kind' in quotaEvidence) {
        const entries = recommendations.get(account.id) ?? [];
        entries.push(quotaEvidence);
        recommendations.set(account.id, entries);
      } else if (quotaEvidence.percentage > 0) {
        rankings[family].push({
          account,
          balance: quotaEvidence,
          score: tierScore + quotaEvidence.percentage,
        });
      }
    }
  }

  rankings.gemini.sort((left, right) => right.score - left.score);
  rankings.claude.sort((left, right) => right.score - left.score);

  for (const target of CloudSwitchTargetSchema.options) {
    if (target === 'acp' && !accounts.some((account) => account.is_active_acp !== undefined)) {
      continue;
    }
    let [gemini, nextGemini] = rankings.gemini.filter(
      ({ account }) => !isCurrentForTarget(account, target),
    );
    let [claude, nextClaude] = rankings.claude.filter(
      ({ account }) => !isCurrentForTarget(account, target),
    );

    if (gemini && claude && gemini.account.id === claude.account.id) {
      // When both families pick the same account, retain the higher-scoring distinct pair.
      if (
        nextClaude &&
        (!nextGemini || gemini.score + nextClaude.score >= nextGemini.score + claude.score)
      ) {
        claude = nextClaude;
      } else if (nextGemini) {
        gemini = nextGemini;
      }
    }

    for (const [family, candidate] of [
      ['gemini', gemini],
      ['claude', claude],
    ] as const) {
      if (!candidate) {
        continue;
      }

      const { account, balance } = candidate;
      const entries = recommendations.get(account.id) ?? [];
      const recommendation = entries.find(
        (entry): entry is ManualAccountRecommendation =>
          entry.kind === 'recommended' && entry.family === family,
      );
      if (recommendation) {
        recommendation.targets.push(target);
      } else {
        entries.push({ kind: 'recommended', family, balance, targets: [target] });
        recommendations.set(account.id, entries);
      }
    }
  }

  return recommendations;
}
