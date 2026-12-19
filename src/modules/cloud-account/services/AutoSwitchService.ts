import { subscriptionTierRank } from '../utils/subscription-tier';
import { activeAcpAccountId } from './acp-client';
import { z } from 'zod';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { isAccountOAuthRecoveryBlocked } from '@/modules/cloud-account/persistence/oauth-recovery-service';
import { CloudAccountSettingsStore } from '@/modules/cloud-account/persistence/cloud-account-settings-store';
import type { CloudAccountAutoSwitchTrigger } from '@/modules/cloud-account/cloud-account-switch-history.schema';
import {
  AutoSwitchModelsConfigSchema,
  type AutoSwitchModelConfig,
  type CloudAccount,
} from '@/modules/cloud-account/types';
import { switchCloudAccountCore } from './cloud-account-switch.service';
import { logger } from '@/shared/logging/logger';
import type { CloudSwitchTarget } from '@/shared/platform/antigravityAppTarget';
import {
  applyQuotaLowerBound,
  collectQuotaGroupBucketPercentages,
  getDedicatedQuotaGroupFamilyId,
  getMinimumQuotaPercentage,
} from '@/modules/cloud-account/utils/quota-groups';
import { getQuotaModelFamilyId } from '@/modules/cloud-account/utils/quota-model-families';
import { getCloudAutoSwitchScope } from './cloud-account-auto-switch-scope';

interface AccountSelectionScore {
  priorityScore: number | null;
  fallbackScore: number;
}

interface AccountRank {
  score: AccountSelectionScore;
  tierRank: number;
  index: number;
}

function compareAccountRank(a: AccountRank, b: AccountRank): number {
  const left = a.score.priorityScore;
  const right = b.score.priorityScore;
  if (left !== right) {
    if (left === null) {
      return 1;
    }
    if (right === null) {
      return -1;
    }
    return right - left;
  }
  if (a.tierRank !== b.tierRank) {
    return b.tierRank - a.tierRank;
  }
  const difference = b.score.fallbackScore - a.score.fallbackScore;
  return difference !== 0 ? difference : a.index - b.index;
}

type QuotaModelEntry = [string, NonNullable<CloudAccount['quota']>['models'][string]];

const BooleanSettingSchema = z.boolean();
const AUTO_SWITCH_DEPLETION_THRESHOLD_PERCENT = 5;

export class AutoSwitchService {
  private static effects = {
    switchAccount: (
      accountId: string,
      target: CloudSwitchTarget | undefined,
      trigger: CloudAccountAutoSwitchTrigger,
      expectedAcpRefresh?: string,
    ) =>
      switchCloudAccountCore(accountId, target, {
        presentationReason: 'auto',
        trigger,
        expectedAcpRefresh,
      }),
    onSwitched: (_accountId: string, _email: string, _target?: CloudSwitchTarget): void => {},
  };
  static configureEffects(effects: {
    switchAccount(
      accountId: string,
      target: CloudSwitchTarget | undefined,
      trigger: CloudAccountAutoSwitchTrigger,
      expectedAcpRefresh?: string,
    ): Promise<void>;
    onSwitched(accountId: string, email: string, target?: CloudSwitchTarget): void;
  }): void {
    this.effects = effects;
  }
  /**
   * Finds the best cloud account to switch to.
   * Criteria:
   * 1. Exclude the current account.
   * 2. Status is 'active'.
   * 3. Has quota > 5% in the best available model of every enabled quota group.
   * 4. Rank by priority model quota, subscription, then other enabled model quota.
   */
  static async findBestAccount(
    currentAccountId: string,
    allowedAccountIds?: ReadonlySet<string>,
  ): Promise<CloudAccount | null> {
    const accounts = await CloudAccountRepo.getAccounts();
    const config =
      CloudAccountSettingsStore.getSetting(
        'auto_switch_models',
        {},
        AutoSwitchModelsConfigSchema,
      ) || {};

    // Filter potential candidates
    const candidates = accounts.filter((acc) => {
      if (isAccountOAuthRecoveryBlocked(acc.id)) {
        return false;
      }
      if (acc.id === currentAccountId) return false;
      if (allowedAccountIds && !allowedAccountIds.has(acc.id)) {
        return false;
      }
      if (acc.status !== 'active') return false; // Rate limited or expired accounts are skipped
      if (!acc.quota) return false; // No quota data means risky

      return !this.isAccountDepleted(acc);
    });

    if (candidates.length === 0) return null;

    const rankedCandidates = candidates.map((account, index) => ({
      account,
      index,
      score: this.calculateAccountScore(account, config),
      tierRank: subscriptionTierRank(account.quota?.subscription_tier) ?? 0,
    }));

    rankedCandidates.sort(compareAccountRank);

    return rankedCandidates[0].account;
  }

  private static getModelConfig(config: Record<string, AutoSwitchModelConfig>, modelId: string) {
    const normalizedModelId = modelId.replace(/^models\//i, '');
    return config[modelId] ?? config[normalizedModelId];
  }

  private static calculateAccountScore(
    account: CloudAccount,
    config: Record<string, AutoSwitchModelConfig>,
  ): AccountSelectionScore {
    if (!account.quota?.models) {
      return { priorityScore: null, fallbackScore: 0 };
    }

    const entries = Object.entries(account.quota.models) as QuotaModelEntry[];

    // 1. Get priority models that are enabled and exist in this account
    const priorityEntries = entries.filter(([modelId]) => {
      const modelConfig = this.getModelConfig(config, modelId);
      return modelConfig?.enabled && modelConfig?.priority;
    });
    const priorityScore = this.calculateCohortScore(account, priorityEntries);

    // 2. Score the enabled non-priority cohort independently.
    const fallbackEntries = entries.filter(([modelId]) => {
      const modelConfig = this.getModelConfig(config, modelId);
      return modelConfig ? modelConfig.enabled && !modelConfig.priority : true;
    });
    const fallbackScore = this.calculateCohortScore(account, fallbackEntries) ?? 0;

    return { priorityScore, fallbackScore };
  }

  private static calculateCohortScore(
    account: CloudAccount,
    entries: QuotaModelEntry[],
  ): number | null {
    if (entries.length === 0) {
      return null;
    }

    const modelScore =
      entries.reduce((total, [, model]) => total + model.percentage, 0) / entries.length;
    const matchTokens = this.getQuotaGroupMatchTokens(entries.map(([modelId]) => modelId));
    const groupScore = getMinimumQuotaPercentage(
      collectQuotaGroupBucketPercentages(account.quota?.quota_groups, matchTokens),
    );

    return applyQuotaLowerBound(modelScore, groupScore);
  }

  private static getQuotaGroupMatchTokens(modelIds: string[]): string[] {
    const tokens = new Set<string>();

    for (const modelId of modelIds) {
      const normalizedModelId = modelId
        .replace(/^models\//i, '')
        .trim()
        .toLowerCase();
      if (!normalizedModelId) {
        continue;
      }

      tokens.add(normalizedModelId);
      if (normalizedModelId.startsWith('gemini-')) {
        tokens.add('gemini');
      } else if (
        normalizedModelId.startsWith('claude-') ||
        /(?:^|-)(?:opus|sonnet|haiku)(?:-|$)/.test(normalizedModelId)
      ) {
        tokens.add('claude');
        tokens.add('3p');
      } else if (normalizedModelId.startsWith('gpt-')) {
        tokens.add('gpt');
        tokens.add('3p');
      }
    }

    return [...tokens];
  }

  /**
   * Triggered by Monitor Service or UI.
   * Checks if we need to switch from the current account.
   */
  static async checkAndSwitchIfNeeded(appTarget?: CloudSwitchTarget | undefined): Promise<boolean> {
    const enabled = CloudAccountSettingsStore.getSetting(
      'auto_switch_enabled',
      false,
      BooleanSettingSchema,
    );
    if (!enabled) return false;

    // Get current active account for the target
    const accounts = await CloudAccountRepo.getAccounts();
    const activeAccountId =
      appTarget === 'acp'
        ? await activeAcpAccountId(accounts)
        : CloudAccountSettingsStore.getActiveAccountIdForTarget(appTarget);
    const targetAccount = activeAccountId
      ? accounts.find((account) => account.id === activeAccountId)
      : undefined;

    if (activeAccountId && !targetAccount) {
      logger.warn(
        `AutoSwitch: Active account ${activeAccountId} for target ${appTarget ?? 'default'} no longer exists; falling back to the global active account.`,
      );
    }

    const currentAccount =
      targetAccount ??
      (appTarget === 'acp' ? undefined : accounts.find((account) => account.is_active));

    // If no active account, maybe we should pick one?
    if (!currentAccount) return false;
    const scope = getCloudAutoSwitchScope();
    if (scope.mode === 'selected' && !scope.accountIds.includes(currentAccount.id)) {
      return false;
    }

    // Check if current is depleted
    const isDepleted = this.isAccountDepleted(currentAccount);

    const isRateLimited = currentAccount.status === 'rate_limited';
    if (isDepleted || isRateLimited) {
      logger.info(
        `AutoSwitch: Current account ${currentAccount.email} is depleted or rate limited.`,
      );

      const allowed = scope.mode === 'selected' ? new Set(scope.accountIds) : undefined;
      const nextAccount = await this.findBestAccount(currentAccount.id, allowed);
      if (nextAccount) {
        const latestScope = getCloudAutoSwitchScope();
        if (
          latestScope.mode === 'selected' &&
          (!latestScope.accountIds.includes(currentAccount.id) ||
            !latestScope.accountIds.includes(nextAccount.id))
        ) {
          return false;
        }
        logger.info(`AutoSwitch: Switching to ${nextAccount.email}...`);

        // Perform the switch
        const trigger = isRateLimited
          ? isDepleted
            ? 'quota-and-rate-limited'
            : 'rate-limited'
          : 'quota';
        if (appTarget === 'acp') {
          if (
            !currentAccount.token.refresh_token ||
            (await activeAcpAccountId(accounts)) !== currentAccount.id
          ) {
            return false;
          }
          await this.effects.switchAccount(
            nextAccount.id,
            appTarget,
            trigger,
            currentAccount.token.refresh_token,
          );
        } else {
          await this.effects.switchAccount(nextAccount.id, appTarget, trigger);
        }

        // Show Desktop Notification to alert the user of the switch
        try {
          this.effects.onSwitched(nextAccount.id, nextAccount.email, appTarget);
        } catch (err) {
          logger.error('Failed to show auto-switch desktop notification', err);
        }

        return true;
      } else {
        logger.warn('AutoSwitch: No healthy accounts available to switch to.');
      }
    }

    return false;
  }

  static isAccountDepleted(account: CloudAccount): boolean {
    if (!account.quota) return false;

    const config =
      CloudAccountSettingsStore.getSetting(
        'auto_switch_models',
        {},
        AutoSwitchModelsConfigSchema,
      ) || {};

    const enabledModels = Object.entries(account.quota.models).filter(([modelId]) => {
      const modelConfig = this.getModelConfig(config, modelId);
      return modelConfig ? modelConfig.enabled : true;
    });

    if (enabledModels.length === 0) {
      return false; // No enabled models, so not depleted
    }

    const maxPercentageByQuotaGroup = new Map<string, number>();
    for (const [modelId, model] of enabledModels) {
      const normalizedModelId = modelId.replace(/^models\//i, '').toLowerCase();
      let quotaGroupId = normalizedModelId;

      if (normalizedModelId.includes('image')) {
        quotaGroupId = normalizedModelId.includes('flash')
          ? 'gemini-3.1-flash-image'
          : 'gemini-3-pro-image';
      } else if (normalizedModelId.includes('flash')) {
        quotaGroupId = 'gemini-3-flash';
      } else if (normalizedModelId.includes('pro')) {
        quotaGroupId = 'gemini-3-pro-high';
      } else if (
        normalizedModelId.includes('claude') ||
        normalizedModelId.includes('opus') ||
        normalizedModelId.includes('sonnet') ||
        normalizedModelId.includes('haiku')
      ) {
        quotaGroupId = 'claude';
      }

      const currentMaximum = maxPercentageByQuotaGroup.get(quotaGroupId) ?? -1;
      if (model.percentage > currentMaximum) {
        maxPercentageByQuotaGroup.set(quotaGroupId, model.percentage);
      }
    }

    const anyQuotaGroupDepleted = [...maxPercentageByQuotaGroup.values()].some(
      (percentage) => percentage <= AUTO_SWITCH_DEPLETION_THRESHOLD_PERCENT,
    );
    if (anyQuotaGroupDepleted) {
      return true;
    }

    // Check quota groups
    const depletedGroups = (account.quota.quota_groups || []).filter((g) => {
      const lowestBucket = g.buckets.reduce(
        (min, b) => Math.min(min, Math.round(b.remaining_fraction * 100)),
        100,
      );
      return lowestBucket <= AUTO_SWITCH_DEPLETION_THRESHOLD_PERCENT;
    });

    if (depletedGroups.length > 0) {
      const anyAffected = depletedGroups.some((group) => {
        const dedicatedFamilyId = getDedicatedQuotaGroupFamilyId(group);
        if (dedicatedFamilyId !== undefined) {
          return enabledModels.some(
            ([modelId]) => getQuotaModelFamilyId(modelId) === dedicatedFamilyId,
          );
        }

        const groupText = [group.display_name, group.description]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return enabledModels.some(([modelId]) => {
          const normalizedModelId = modelId.replace(/^models\//i, '').toLowerCase();
          const modelPart = normalizedModelId.split('-')[0]; // 'claude' or 'gemini' etc.
          return groupText.includes(modelPart) || groupText.includes(normalizedModelId);
        });
      });
      if (anyAffected) {
        return true;
      }
    }

    return false;
  }
}
