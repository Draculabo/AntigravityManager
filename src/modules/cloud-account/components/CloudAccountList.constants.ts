import type { AccountSortKey, QuotaStatus } from '@/modules/cloud-account/utils/quota-display';

export type GridLayout = 'auto' | '2-col' | '3-col' | 'list' | 'compact';

export const CLOUD_ACCOUNT_AUTO_ROW_GRID_CLASS =
  'grid-cols-1 gap-x-2.5 px-3 @[600px]:grid-cols-[minmax(132px,1.1fr)_minmax(76px,0.55fr)_minmax(130px,1.35fr)_165px] @[760px]:gap-x-3 @[760px]:px-3.5 @[760px]:grid-cols-[minmax(158px,1.15fr)_minmax(126px,0.9fr)_minmax(220px,1.65fr)_168px] @[960px]:gap-x-4 @[960px]:px-4 @[960px]:grid-cols-[minmax(196px,1.25fr)_minmax(144px,1fr)_minmax(348px,2.65fr)_178px]';

export const GRID_LAYOUT_CLASSES: Record<GridLayout, string> = {
  auto: 'grid gap-4 min-[1200px]:grid-cols-2 xl:grid-cols-3',
  '2-col': 'grid grid-cols-1 gap-4 @[596px]/accounts:grid-cols-2',
  '3-col': 'grid grid-cols-1 gap-4 @[596px]/accounts:grid-cols-2 @[902px]/accounts:grid-cols-3',
  list: 'grid gap-4 grid-cols-1',
  compact: 'flex flex-col gap-2',
};

export const GLOBAL_QUOTA_BAR_COLOR_CLASS_BY_STATUS: Record<QuotaStatus, string> = {
  high: 'bg-success',
  medium: 'bg-warning',
  low: 'bg-destructive',
};

export const GLOBAL_QUOTA_TEXT_COLOR_CLASS_BY_STATUS: Record<QuotaStatus, string> = {
  high: 'text-success font-semibold',
  medium: 'text-warning font-semibold',
  low: 'text-destructive font-semibold',
};

export const CLOUD_ACCOUNT_SORT_OPTIONS = [
  'recently-used',
  'quota-overall',
  'quota-claude',
  'quota-pro3',
  'quota-flash',
] as const;

export const CLOUD_ACCOUNT_SORT_I18N_KEYS: Record<Extract<AccountSortKey, string>, string> = {
  'recently-used': 'cloud.sort.recentlyUsed',
  'quota-overall': 'cloud.sort.quotaOverall',
  'quota-claude': 'cloud.sort.quotaClaude',
  'quota-pro3': 'cloud.sort.quotaPro3',
  'quota-flash': 'cloud.sort.quotaFlash',
};
