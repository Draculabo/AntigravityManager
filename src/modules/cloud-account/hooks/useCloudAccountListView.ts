import { useMemo } from 'react';
import {
  normalizeCloudAccountOrganizationName,
  type OrganizedCloudAccountView,
} from '../cloud-account-organization.schema';
import type { AppConfig } from '@/modules/config/types';
import {
  buildAccountTierOptions,
  filterAndSortCloudAccounts,
  getEffectiveSelectedTierKeys,
  type AccountTierOption,
} from '@/modules/cloud-account/utils/account-tier-filter';
import type { AccountSortKey } from '@/modules/cloud-account/utils/quota-display';
import { getAccountPoolState, type AccountPoolState } from '../utils/account-pool-summary';
import {
  getManualAccountRecommendations,
  type ManualAccountRecommendations,
} from '@/modules/cloud-account/utils/manual-account-recommendation';

const EMPTY_ACCOUNTS: OrganizedCloudAccountView[] = [];
const EMPTY_SELECTED_TIER_KEYS: string[] = [];
const EMPTY_MODEL_VISIBILITY: Record<string, boolean> = {};

export interface CloudAccountListFilter {
  email: string;
  health: 'all' | AccountPoolState | 'rate-limited';
  group?: string | null;
  tag?: string | null;
}

export const DEFAULT_CLOUD_ACCOUNT_LIST_FILTER: CloudAccountListFilter = {
  email: '',
  health: 'all',
};

export interface CloudAccountListView {
  sortedAccounts: OrganizedCloudAccountView[];
  recommendationsByAccount: ManualAccountRecommendations;
  tierOptions: AccountTierOption[];
  effectiveSelectedTierKeys: string[];
  effectiveSelectedTierKeySet: Set<string>;
  hasActiveTierFilter: boolean;
  visibleAccountIds: string[];
}

export function useCloudAccountListView(
  accounts: OrganizedCloudAccountView[] | undefined,
  config: Pick<AppConfig, 'account_tier_filter' | 'model_visibility'> | undefined,
  currentSort: AccountSortKey,
  { email, health, group, tag }: CloudAccountListFilter,
): CloudAccountListView {
  const sourceAccounts = accounts ?? EMPTY_ACCOUNTS;
  const selectedTierKeys = config?.account_tier_filter ?? EMPTY_SELECTED_TIER_KEYS;
  const modelVisibility = config?.model_visibility ?? EMPTY_MODEL_VISIBILITY;

  const tierOptions = useMemo(() => buildAccountTierOptions(sourceAccounts), [sourceAccounts]);
  const effectiveSelectedTierKeys = useMemo(
    () => getEffectiveSelectedTierKeys(selectedTierKeys, tierOptions),
    [selectedTierKeys, tierOptions],
  );
  const effectiveSelectedTierKeySet = useMemo(
    () => new Set(effectiveSelectedTierKeys),
    [effectiveSelectedTierKeys],
  );

  const sortedAccounts = useMemo(() => {
    const query = email.trim().toLowerCase();
    const tierFiltered = filterAndSortCloudAccounts(sourceAccounts, {
      selectedTierKeys: effectiveSelectedTierKeys,
      sortKey: currentSort,
      modelVisibility,
      tierOptions,
    });
    return tierFiltered.filter((account) => {
      if (query && !account.email.toLowerCase().includes(query)) {
        return false;
      }
      const organization = account.organization;
      if (
        group &&
        (!organization?.group ||
          normalizeCloudAccountOrganizationName(organization.group) !== group)
      ) {
        return false;
      }
      if (
        tag &&
        !organization?.tags.some((name) => normalizeCloudAccountOrganizationName(name) === tag)
      ) {
        return false;
      }
      if (health === 'rate-limited') {
        return account.status === 'rate_limited';
      }
      if (health === 'all') {
        return true;
      }
      const state =
        account.health?.service_disabled || account.status_reason === 'service_disabled'
          ? 'exception'
          : getAccountPoolState(account);
      return state === health && (health !== 'enabled-normal' || account.status === 'active');
    });
  }, [
    currentSort,
    effectiveSelectedTierKeys,
    email,
    health,
    group,
    tag,
    modelVisibility,
    sourceAccounts,
    tierOptions,
  ]);

  const recommendationsByAccount = useMemo(
    () => getManualAccountRecommendations(sourceAccounts),
    [sourceAccounts],
  );

  const visibleAccountIds = useMemo(
    () => sortedAccounts.map((account) => account.id),
    [sortedAccounts],
  );

  return {
    sortedAccounts,
    recommendationsByAccount,
    tierOptions,
    effectiveSelectedTierKeys,
    effectiveSelectedTierKeySet,
    hasActiveTierFilter: effectiveSelectedTierKeys.length > 0,
    visibleAccountIds,
  };
}
