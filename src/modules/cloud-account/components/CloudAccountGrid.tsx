import { CloudAccountSelectAllButton } from './CloudAccountSelectAllButton';
import { SelectableCloudAccountCard } from './SelectableCloudAccountCard';
import { useTranslation } from 'react-i18next';
import { FeedbackState } from '@/components/ui/feedback-state';
import { Button } from '@/components/ui/button';
import { CompactCloudAccountCard } from '@/modules/cloud-account/components/CloudAccountCard';
import { cn } from '@/shared/ui/utils';
import {
  CLOUD_ACCOUNT_AUTO_ROW_GRID_CLASS,
  GRID_LAYOUT_CLASSES,
  type GridLayout,
} from '@/modules/cloud-account/components/CloudAccountList.constants';
import type { CloudSwitchTarget } from '@/shared/platform/antigravityAppTarget';
import type { OrganizedCloudAccountView } from '../cloud-account-organization.schema';
import type { QuotaWindow } from '@/modules/cloud-account/utils/quota-groups';
import type { QuotaGroupVisibility } from '@/modules/cloud-account/utils/quota-group-visibility';
import type { ManualAccountRecommendations } from '@/modules/cloud-account/utils/manual-account-recommendation';

interface CloudAccountGridProps {
  accounts: OrganizedCloudAccountView[];
  sourceAccountCount: number;
  gridLayout: GridLayout;
  quotaWindow: QuotaWindow;
  quotaGroupVisibility: QuotaGroupVisibility;
  isMinimalMode?: boolean;
  recommendationsByAccount: ManualAccountRecommendations;
  hasActiveTierFilter: boolean;
  refreshingAccountId?: string;
  deletingAccountId?: string;
  switchingAccountId?: string;
  switchingTarget?: CloudSwitchTarget;
  onRefresh: (id: string) => void;
  onDelete: (id: string) => void;
  onSwitch: (id: string, appTarget?: CloudSwitchTarget) => void;
  onManageIdentity: (id: string) => void;
  onResetTierFilter: () => void;
}

export function CloudAccountGrid({
  accounts,
  sourceAccountCount,
  gridLayout,
  quotaWindow,
  quotaGroupVisibility,
  isMinimalMode,
  recommendationsByAccount,
  hasActiveTierFilter,
  refreshingAccountId,
  deletingAccountId,
  switchingAccountId,
  switchingTarget,
  onRefresh,
  onDelete,
  onSwitch,
  onManageIdentity,
  onResetTierFilter,
}: CloudAccountGridProps) {
  const { t } = useTranslation();

  const isAutoRowLayout = gridLayout === 'auto';
  const showAutoHeader = isAutoRowLayout && accounts.length > 0;
  const quotaColumnLabel =
    quotaWindow === '5h'
      ? t('cloud.quota-window.five-hours')
      : quotaWindow === 'weekly'
        ? t('cloud.quota-window.weekly')
        : `${t('cloud.quota-window.five-hours-short')} / ${t('cloud.quota-window.weekly-short')}`;
  const containerClassName = isAutoRowLayout
    ? accounts.length > 0
      ? '@container bg-card border-border divide-border flex flex-col divide-y overflow-hidden rounded-lg border'
      : 'grid grid-cols-1 gap-4'
    : GRID_LAYOUT_CLASSES[gridLayout];

  return (
    <div data-slot="cloud-account-grid" className={containerClassName}>
      {showAutoHeader && (
        <div
          data-slot="cloud-account-row-header"
          className={cn(
            'bg-muted/35 text-muted-foreground/90 hidden items-center py-2 text-xs font-medium tracking-[0.02em] uppercase @[600px]:grid',
            CLOUD_ACCOUNT_AUTO_ROW_GRID_CLASS,
          )}
        >
          <div className="flex items-center gap-1">
            <CloudAccountSelectAllButton
              iconOnly
              visibleAccountIds={accounts.map((account) => account.id)}
            />
            {t('cloud.card.routing-account')}
          </div>
          <span>{t('cloud.card.client-usage')}</span>
          <span>{quotaColumnLabel}</span>
          <span className="text-right">{t('cloud.card.actions')}</span>
        </div>
      )}
      {accounts.map((account) =>
        gridLayout === 'compact' ? (
          <CompactCloudAccountCard
            key={account.id}
            account={account}
            quotaWindow={quotaWindow}
            quotaGroupVisibility={quotaGroupVisibility}
            isMinimalMode={isMinimalMode}
            onRefresh={onRefresh}
            onDelete={onDelete}
            onSwitch={onSwitch}
            onManageIdentity={onManageIdentity}
            isRefreshing={refreshingAccountId === account.id}
            isDeleting={deletingAccountId === account.id}
            isSwitching={switchingAccountId === account.id}
            switchingTarget={switchingAccountId === account.id ? switchingTarget : undefined}
            recommendations={recommendationsByAccount.get(account.id)}
          />
        ) : (
          <SelectableCloudAccountCard
            key={account.id}
            account={account}
            presentation={isAutoRowLayout ? 'row' : 'card'}
            quotaWindow={quotaWindow}
            quotaGroupVisibility={quotaGroupVisibility}
            isMinimalMode={isMinimalMode}
            onRefresh={onRefresh}
            onDelete={onDelete}
            onSwitch={onSwitch}
            onManageIdentity={onManageIdentity}
            isRefreshing={refreshingAccountId === account.id}
            isDeleting={deletingAccountId === account.id}
            isSwitching={switchingAccountId === account.id}
            recommendations={recommendationsByAccount.get(account.id)}
          />
        ),
      )}

      {accounts.length === 0 && hasActiveTierFilter && sourceAccountCount > 0 && (
        <FeedbackState
          kind="empty"
          title={t('cloud.list.noFilteredAccounts')}
          description={t('cloud.feedback.filtered-description')}
          className="bg-card col-span-full rounded-lg border"
        >
          <Button variant="outline" size="sm" onClick={onResetTierFilter}>
            {t('cloud.tierFilter.reset')}
          </Button>
        </FeedbackState>
      )}

      {accounts.length === 0 && (!hasActiveTierFilter || sourceAccountCount === 0) && (
        <FeedbackState
          kind="empty"
          title={t('cloud.list.noAccounts')}
          description={t('cloud.feedback.empty-description')}
          className="bg-card col-span-full rounded-lg border"
        />
      )}
    </div>
  );
}
