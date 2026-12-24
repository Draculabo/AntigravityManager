import { useMemo } from 'react';
import type { QuotaWindow } from '../utils/quota-groups';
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
  healthCounts: { all: number; normal: number; exception: number };
  sortedAccounts: OrganizedCloudAccountView[];
  recommendationsByAccount: ManualAccountRecommendations;
  tierOptions: AccountTierOption[];
  effectiveSelectedTierKeys: string[];
  effectiveSelectedTierKeySet: Set<string>;
  hasActiveTierFilter: boolean;
  visibleAccountIds: string[];
}

function matchesAccountSearch(account: OrganizedCloudAccountView, query: string): boolean {
  if (!query || account.email.toLowerCase().includes(query)) {
    return true;
  }
  if (account.name?.normalize().toLowerCase().includes(query)) {
    return true;
  }
  return account.organization?.alias?.toLowerCase().includes(query) ?? false;
}

function matchesAccountIdentity(
  account: OrganizedCloudAccountView,
  { email, group, tag }: Omit<CloudAccountListFilter, 'health'>,
): boolean {
  if (!matchesAccountSearch(account, email)) {
    return false;
  }
  const organization = account.organization;
  if (
    group &&
    (!organization?.group || normalizeCloudAccountOrganizationName(organization.group) !== group)
  ) {
    return false;
  }
  if (
    tag &&
    !organization?.tags.some((name) => normalizeCloudAccountOrganizationName(name) === tag)
  ) {
    return false;
  }
  return true;
}
function matchesHealth(
  account: OrganizedCloudAccountView,
  health: CloudAccountListFilter['health'],
) {
  switch (health) {
    case 'all':
      return true;
    case 'rate-limited':
      return account.status === 'rate_limited';
    case 'enabled-normal':
      return account.status === 'active' && getAccountPoolState(account) === health;
    default:
      return getAccountPoolState(account) === health;
  }
}

export function useCloudAccountListView(
  accounts: OrganizedCloudAccountView[] | undefined,
  config: Pick<AppConfig, 'account_tier_filter' | 'model_visibility'> | undefined,
  currentSort: AccountSortKey,
  { email, health, group, tag }: CloudAccountListFilter,
  quotaWindow: QuotaWindow = 'both',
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

  const { sortedAccounts, healthCounts } = useMemo(() => {
    const query = normalizeCloudAccountOrganizationName(email);
    const tierFiltered = filterAndSortCloudAccounts(sourceAccounts, {
      selectedTierKeys: effectiveSelectedTierKeys,
      sortKey: currentSort,
      quotaWindow,
      modelVisibility,
      tierOptions,
    });
    const filter = { email: query, group, tag };
    const matching = tierFiltered.filter((account) => matchesAccountIdentity(account, filter));
    const byHealth = (health: CloudAccountListFilter['health']) =>
      matching.filter((account) => matchesHealth(account, health));
    return {
      sortedAccounts: health === 'all' ? matching : byHealth(health),
      healthCounts: {
        all: matching.length,
        normal: byHealth('enabled-normal').length,
        exception: byHealth('exception').length,
      },
    };
  }, [
    currentSort,
    quotaWindow,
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
    healthCounts,
    recommendationsByAccount,
    tierOptions,
    effectiveSelectedTierKeys,
    effectiveSelectedTierKeySet,
    hasActiveTierFilter: effectiveSelectedTierKeys.length > 0,
    visibleAccountIds,
  };
}
