import {
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  Columns2,
  Columns3,
  LayoutGrid,
  LayoutList,
  List,
  RefreshCcw,
  SlidersHorizontal,
  SortAsc,
  Zap,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { AccountTierFilterDropdown } from '@/modules/cloud-account/components/AccountTierFilterDropdown';
import { CloudAccountLoginDialog } from './CloudAccountLoginDialog';
import { CloudAccountTransferMenu } from './CloudAccountTransferMenu';
import { CloudAccountSelectAllButton } from './CloudAccountSelectAllButton';
import { QuotaGroupVisibilityMenuItems } from './QuotaGroupVisibilityMenu';
import {
  CLOUD_ACCOUNT_SORT_I18N_KEYS,
  CLOUD_ACCOUNT_SORT_OPTIONS,
  type GridLayout,
} from '@/modules/cloud-account/components/CloudAccountList.constants';
import type { AccountTierOption } from '@/modules/cloud-account/utils/account-tier-filter';
import type { AccountSortKey } from '@/modules/cloud-account/utils/quota-display';
import type { QuotaWindow } from '@/modules/cloud-account/utils/quota-groups';
import type { QuotaGroupVisibility } from '@/modules/cloud-account/utils/quota-group-visibility';

const LAYOUT_OPTIONS = [
  { value: 'auto', icon: LayoutGrid, labelKey: 'cloud.layout.auto' },
  { value: '2-col', icon: Columns2, labelKey: 'cloud.layout.twoCol' },
  { value: '3-col', icon: Columns3, labelKey: 'cloud.layout.threeCol' },
  { value: 'list', icon: List, labelKey: 'cloud.layout.list' },
  { value: 'compact', icon: LayoutList, labelKey: 'cloud.layout.compact' },
] as const satisfies readonly {
  value: GridLayout;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  labelKey: string;
}[];

interface CloudAccountToolbarProps {
  title?: React.ReactNode;
  accountSummary?: React.ReactNode;
  routingControl?: React.ReactNode;
  switchHistoryControl?: React.ReactNode;
  searchFiltersControl?: React.ReactNode;
  secondaryFiltersControl?: React.ReactNode;
  notices?: React.ReactNode;
  visibleCount?: React.ReactNode;
  visibleAccountIds: string[];
  autoSwitchEnabled: boolean | undefined;
  isSettingsLoading: boolean;
  isSetAutoSwitchPending: boolean;
  isForcePollPending: boolean;
  tierOptions: AccountTierOption[];
  effectiveSelectedTierKeySet: Set<string>;
  hasActiveTierFilter: boolean;
  tierFilterButtonLabel: string;
  currentSort: AccountSortKey;
  sortModels?: readonly string[];
  gridLayout: GridLayout;
  quotaWindow: QuotaWindow;
  quotaGroupVisibility: QuotaGroupVisibility;
  isMinimalMode: boolean;
  getTierOptionLabel: (key: string, label: string) => string;
  onToggleAutoSwitch: (checked: boolean) => void;
  onForcePoll: () => void;
  onResetTierFilter: () => void;
  onToggleTierFilter: (tierKey: string, checked: boolean) => void;
  onSortChange: (sortKey: AccountSortKey) => void;
  onUpdateGridLayout: (layout: GridLayout) => void;
  onQuotaWindowChange: (quotaWindow: QuotaWindow) => void;
  onQuotaGroupVisibilityChange: (value: QuotaGroupVisibility) => void;
  onToggleMinimalMode: (enabled: boolean) => void;
}

export function CloudAccountToolbar({
  title,
  accountSummary,
  routingControl,
  switchHistoryControl,
  searchFiltersControl,
  secondaryFiltersControl,
  notices,
  visibleCount,
  visibleAccountIds,
  autoSwitchEnabled,
  isSettingsLoading,
  isSetAutoSwitchPending,
  isForcePollPending,
  tierOptions,
  effectiveSelectedTierKeySet,
  hasActiveTierFilter,
  tierFilterButtonLabel,
  currentSort,
  sortModels = [],
  gridLayout,
  quotaWindow,
  quotaGroupVisibility,
  isMinimalMode,
  getTierOptionLabel,
  onToggleAutoSwitch,
  onForcePoll,
  onResetTierFilter,
  onToggleTierFilter,
  onSortChange,
  onUpdateGridLayout,
  onQuotaWindowChange,
  onQuotaGroupVisibilityChange,
  onToggleMinimalMode,
}: CloudAccountToolbarProps) {
  const { t } = useTranslation();

  const currentSortLabel =
    typeof currentSort === 'string'
      ? t(CLOUD_ACCOUNT_SORT_I18N_KEYS[currentSort])
      : currentSort.model;
  const activeLayout =
    LAYOUT_OPTIONS.find((option) => option.value === gridLayout) ?? LAYOUT_OPTIONS[0];

  const hasHeaderBand = Boolean(title || accountSummary || !isMinimalMode || switchHistoryControl);

  return (
    <div data-slot="cloud-account-toolbar" className="@container flex flex-col gap-3">
      {hasHeaderBand && (
        <header className="border-border flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b pb-3">
          <div className="min-w-0 space-y-1">
            {(title || accountSummary || !isMinimalMode) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="w-full">{title}</div>
                {accountSummary}
                {!isMinimalMode && (
                  <div
                    data-slot="auto-switch-control"
                    className="inline-flex max-w-full flex-nowrap items-center gap-2"
                  >
                    <Zap
                      aria-hidden="true"
                      className={`size-3.5 shrink-0 ${
                        autoSwitchEnabled ? 'text-primary' : 'text-muted-foreground'
                      }`}
                    />
                    <Label
                      htmlFor="auto-switch"
                      className="text-muted-foreground min-w-0 cursor-default text-xs leading-snug font-medium"
                      title={t('cloud.auto-switch-description')}
                    >
                      {t('cloud.auto-switch-client')}
                    </Label>
                    <Switch
                      id="auto-switch"
                      className="shrink-0"
                      checked={!!autoSwitchEnabled}
                      onCheckedChange={onToggleAutoSwitch}
                      disabled={isSettingsLoading || isSetAutoSwitchPending}
                    />
                  </div>
                )}
                {!isMinimalMode && switchHistoryControl}
              </div>
            )}
          </div>

          <div className="flex max-w-full flex-wrap items-center gap-2 @max-[720px]:gap-1.5 @max-[720px]:[&_button:not([data-size=icon])]:px-2 [@media(max-width:760px)]:w-full">
            {!isMinimalMode ? (
              <>
                {routingControl}

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onForcePoll}
                  title={t('cloud.checkQuota')}
                  aria-label={t('cloud.checkQuota')}
                  disabled={isForcePollPending}
                  className="cursor-default"
                >
                  <RefreshCcw className={`h-4 w-4 ${isForcePollPending ? 'animate-spin' : ''}`} />
                  {t('cloud.search.refresh')}
                </Button>
                <CloudAccountTransferMenu visibleAccountIds={visibleAccountIds} />
                <CloudAccountLoginDialog />
              </>
            ) : (
              switchHistoryControl
            )}
          </div>
        </header>
      )}

      {notices}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {searchFiltersControl}
        <div className="flex flex-wrap items-center gap-2">
          {' '}
          <div
            className="bg-muted border-border [&_[aria-pressed=true]]:bg-card [&_[aria-pressed=true]]:text-foreground inline-flex h-9 items-center gap-0.5 rounded-full border p-1 [&_[aria-pressed=true]]:shadow-xs"
            role="group"
            aria-label={t('cloud.quota-window.label')}
          >
            <Button
              variant={quotaWindow === 'both' ? 'secondary' : 'ghost'}
              aria-pressed={quotaWindow === 'both'}
              size="xs"
              className="cursor-default px-2"
              onClick={() => onQuotaWindowChange('both')}
            >
              {t('cloud.quota-window.both-short')}
            </Button>
            <Button
              variant={quotaWindow === '5h' ? 'secondary' : 'ghost'}
              aria-pressed={quotaWindow === '5h'}
              size="xs"
              className="cursor-default px-2"
              onClick={() => onQuotaWindowChange('5h')}
            >
              <Clock3 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              {t('cloud.quota-window.five-hours-short')}
            </Button>
            <Button
              variant={quotaWindow === 'weekly' ? 'secondary' : 'ghost'}
              aria-pressed={quotaWindow === 'weekly'}
              size="xs"
              className="cursor-default px-2"
              onClick={() => onQuotaWindowChange('weekly')}
            >
              <CalendarDays className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              {t('cloud.quota-window.weekly-short')}
            </Button>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="max-w-44 cursor-default gap-1.5 px-2.5 text-xs font-medium"
                aria-label={currentSortLabel}
                title={currentSortLabel}
              >
                <SortAsc className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{currentSortLabel}</span>
                <ChevronDown
                  className="text-muted-foreground size-3.5 shrink-0"
                  aria-hidden="true"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-80 w-72 overflow-y-auto"
              side="bottom"
              sideOffset={8}
            >
              {CLOUD_ACCOUNT_SORT_OPTIONS.map((option) => (
                <DropdownMenuItem
                  key={option}
                  className="cursor-default"
                  onClick={() => {
                    onSortChange(option);
                  }}
                >
                  {currentSort === option && <Check className="mr-2 h-4 w-4" />}
                  <span className={currentSort === option ? '' : 'ml-6'}>
                    {t(CLOUD_ACCOUNT_SORT_I18N_KEYS[option])}
                  </span>
                </DropdownMenuItem>
              ))}
              {sortModels.map((model) => (
                <DropdownMenuItem key={model} onSelect={() => onSortChange({ model })}>
                  {typeof currentSort !== 'string' && currentSort.model === model ? (
                    <Check className="mr-2 size-4" />
                  ) : (
                    <span className="w-4" />
                  )}
                  <span className="truncate" title={model}>
                    {model}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 [&_button]:text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {' '}
          {secondaryFiltersControl}
          <div
            className={
              gridLayout === 'auto'
                ? '@[602px]:hidden'
                : 'bg-card border-border inline-flex h-[33px] items-center rounded-full border px-1'
            }
          >
            <CloudAccountSelectAllButton visibleAccountIds={visibleAccountIds} />
          </div>
          <div className="bg-card rounded-lg">
            <AccountTierFilterDropdown
              options={tierOptions}
              selectedKeys={effectiveSelectedTierKeySet}
              hasActiveFilter={hasActiveTierFilter}
              triggerLabel={tierFilterButtonLabel}
              resetLabel={t('cloud.tierFilter.reset')}
              getOptionLabel={(option) => getTierOptionLabel(option.key, option.label)}
              onReset={onResetTierFilter}
              onToggle={onToggleTierFilter}
            />
          </div>
        </div>
        {isMinimalMode && (
          <Button
            variant="secondary"
            size="sm"
            aria-pressed={true}
            className="border-border h-9 cursor-default gap-1.5 border px-2.5 text-xs font-medium"
            title={t('cloud.minimal-mode-description')}
            onClick={() => onToggleMinimalMode(false)}
          >
            <Check className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('cloud.minimal-mode')}</span>
          </Button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="max-w-52 cursor-default gap-1.5 px-2.5 text-xs font-medium"
              aria-label={t('cloud.quota-display.title')}
            >
              <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{t('cloud.quota-display.title')}</span>
              <span className="text-muted-foreground hidden shrink-0 text-xs sm:inline">
                {'· '}
                {t(activeLayout.labelKey)}
              </span>
              <ChevronDown className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72" side="bottom" sideOffset={8}>
            <DropdownMenuRadioGroup
              value={gridLayout}
              onValueChange={(value) => {
                const next = LAYOUT_OPTIONS.find((option) => option.value === value);
                if (next) {
                  onUpdateGridLayout(next.value);
                }
              }}
            >
              {LAYOUT_OPTIONS.map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value} className="gap-2">
                  <option.icon
                    className="text-muted-foreground size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t(option.labelKey)}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>

            <DropdownMenuSeparator />

            <DropdownMenuCheckboxItem
              checked={isMinimalMode}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) => onToggleMinimalMode(checked === true)}
            >
              {t('cloud.minimal-mode')}
            </DropdownMenuCheckboxItem>
            <p className="text-muted-foreground px-2 pb-1 text-xs">
              {t('cloud.minimal-mode-description')}
            </p>

            <DropdownMenuSeparator />

            <QuotaGroupVisibilityMenuItems
              value={quotaGroupVisibility}
              onChange={onQuotaGroupVisibilityChange}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        {visibleCount && (
          <div className="text-muted-foreground ml-auto text-xs tabular-nums">{visibleCount}</div>
        )}
      </div>
    </div>
  );
}
