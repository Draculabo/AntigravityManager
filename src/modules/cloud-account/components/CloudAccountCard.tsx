import { CLOUD_ACCOUNT_AUTO_ROW_GRID_CLASS } from './CloudAccountList.constants';
import { ClientVerification, CopyVerificationLink } from './ClientVerification';
import { AccountRowRecovery } from './AccountRowRecovery';
import { WeeklyBoostBadge } from './WeeklyBoostPanel';
import type { CloudQuotaModelInfo } from '@/modules/cloud-account/types';
import type { OrganizedCloudAccountView } from '../cloud-account-organization.schema';
import { CloudAccountOrganizationLabels } from './CloudAccountOrganization';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/shared/ui/utils';

import {
  MoreVertical,
  History,
  ShieldAlert,
  Trash,
  RefreshCw,
  Box,
  Boxes,
  Power,
  Fingerprint,
  Eye,
  EyeOff,
  Repeat2,
  Terminal,
  Plug,
  TriangleAlert,
  ExternalLink,
  ChevronDown,
} from 'lucide-react';
import { formatAccountLastUsed } from '@/modules/cloud-account/utils/format-last-used';
import { Badge } from '@/components/ui/badge';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/components/ui/use-toast';
import { getLocalizedErrorMessage } from '@/shared/utils/errorMessages';
import { launchWorkspaceForAccount } from '@/modules/workspace/actions/workspace';
import { useAppConfig } from '@/modules/config/hooks/useAppConfig';
import { useProviderGrouping } from '@/modules/cloud-account/hooks/useProviderGrouping';
import { ProviderGroup } from '@/modules/cloud-account/components/ProviderGroup';
import {
  clampQuotaPercentage,
  formatAiCreditsAmount,
  formatResetTimeLabel,
  formatResetTimeTitle,
  getQuotaStatus,
} from '@/modules/cloud-account/utils/quota-display';
import { useState, useRef, useId } from 'react';
import { useAccountModelAvailability } from '../hooks/useAccountModelAvailability';
import { ipc } from '@/ipc/manager';
import { CloudAccountProxyDialog } from '@/modules/cloud-account/components/CloudAccountProxyDialog';
import { ManualWarmupDialog } from './ManualWarmupDialog';
import { CloudAccountProjectIdDialog } from '@/modules/cloud-account/components/CloudAccountProjectIdDialog';
import {
  canShowManualWarmup,
  getCloudAccountHealthBlockKind,
  getCloudAccountBlockedStatusLabel,
} from '@/modules/cloud-account/utils/accountValidationStatus';
import type { CloudSwitchTarget } from '@/shared/platform/antigravityAppTarget';
import { AccountTierBadge } from '@/modules/cloud-account/components/AccountTierBadge';
import { CloudAccountClientStatus } from './CloudAccountClientStatus';
import {
  DEFAULT_QUOTA_GROUP_VISIBILITY,
  eligibleQuotaModelEntries,
  getDetailedQuotaLimit,
  getVisibleAccountQuota,
  quotaBoundaries,
  type QuotaGroupVisibility,
} from '@/modules/cloud-account/utils/quota-group-visibility';
import type { QuotaWindow } from '@/modules/cloud-account/utils/quota-groups';
import { DetailedQuotaDisplay } from '@/modules/cloud-account/components/DetailedQuotaDisplay';
import { AccountQuotaWindowSections } from '@/modules/cloud-account/components/AccountQuotaWindowSections';
import { CurrentCycleUsage } from '@/modules/cloud-account/components/CurrentCycleUsage';
import { AccountQuotaCreditNotice } from '@/modules/cloud-account/components/AccountQuotaCreditNotice';
import { AccountQuotaRefreshNotice } from '@/modules/cloud-account/components/AccountQuotaRefreshNotice';
import { getFiveHourQuotaPercentage } from '@/modules/cloud-account/utils/quota-windows';
import { useQuotaResetClock } from '@/modules/cloud-account/hooks/use-quota-reset-clock';
import {
  CompactModelQuotaDisplay,
  type CompactModelQuotaItem,
} from '@/modules/cloud-account/components/CompactModelQuotaDisplay';
import { ManualRecommendationEvidence } from '@/modules/cloud-account/components/ManualRecommendationEvidence';
import type { ManualAccountRecommendationEvidence } from '@/modules/cloud-account/utils/manual-account-recommendation';
import { QUOTA_TEXT_COLOR_CLASS_BY_STATUS, QUOTA_BAR_COLOR_CLASS_BY_STATUS } from './quota-colors';
import { isWeeklyQuotaBucket } from '@/modules/cloud-account/utils/quota-groups';
import { getQuotaModelFamilyId } from '@/modules/cloud-account/utils/quota-model-families';
import { useOpenAccountValidationLink } from '@/modules/cloud-account/hooks/useOpenAccountValidationLink';
import { ClearServiceDisabledDialog } from '@/modules/cloud-account/components/ClearServiceDisabledDialog';
import {
  isGeminiWeeklyQuotaItem,
  isClaudeOrGptWeeklyQuotaItem,
  isGeminiQuotaGroup,
  isClaudeOrGptQuotaGroup,
} from '@/modules/cloud-account/utils/minimal-mode-preference';

type ModelQuotaEntry = [string, CloudQuotaModelInfo];
type LiveModelAvailability = Awaited<
  ReturnType<typeof ipc.client.gateway.modelAvailability>
>[number];
type CloudAccountCardPresentation = 'card' | 'row';

interface ModelAvailabilityDisplay {
  statusLabel: string;
  reasonLabel: string;
  liveLimitTimingLabel: string;
  isLiveLimitActive: boolean;
  title: string;
}

interface RowQuotaMetric {
  id: string;
  windowTag: string;
  label: string;
  ariaLabel: string;
  percentage: number;
  resetTime?: string;
  title: string;
  availability?: ModelAvailabilityDisplay;
}

type TranslateFn = ReturnType<typeof useTranslation>['t'];

const GEMINI_LEGACY_MODEL_PATTERN = /gemini-[12](\.|$|-)/i;
const GEMINI_PRO_COMBINED_MODEL_ID = 'gemini-3.1-pro-low/high';

const MODEL_DISPLAY_REPLACEMENTS: Array<[string, string]> = [
  ['gemini-4-argon-high', 'Gemini 4 Argon (High)'],
  ['gemini-4-argon', 'Gemini 4 Argon'],
  [GEMINI_PRO_COMBINED_MODEL_ID, 'Gemini 3.1 Pro (Low/High)'],
  ['gemini-3.1-pro-preview', 'Gemini 3.1 Pro Preview'],
  ['gemini-3-pro-image', 'Gemini 3 Pro Image'],
  ['gemini-3.1-pro', 'Gemini 3.1 Pro'],
  ['gemini-3-pro', 'Gemini 3 Pro'],
  ['gemini-3-flash', 'Gemini 3 Flash'],
  ['claude-sonnet-4-6-thinking', 'Claude 4.6 Sonnet (Thinking)'],
  ['claude-sonnet-4-6', 'Claude 4.6 Sonnet'],
  ['claude-sonnet-4-5-thinking', 'Claude 4.5 Sonnet (Thinking)'],
  ['claude-sonnet-4-5', 'Claude 4.5 Sonnet'],
  ['claude-opus-4-6-thinking', 'Claude 4.6 Opus (Thinking)'],
  ['claude-opus-4-5-thinking', 'Claude 4.5 Opus (Thinking)'],
  ['claude-3-5-sonnet', 'Claude 3.5 Sonnet'],
];

function formatCreditsExpiry(expiryDate: string): string {
  if (!expiryDate) {
    return '';
  }

  try {
    const date = new Date(expiryDate);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return expiryDate;
  }
}

function formatModelDisplayName(modelName: string): string {
  let displayName = modelName.replace('models/', '');
  for (const [source, target] of MODEL_DISPLAY_REPLACEMENTS) {
    displayName = displayName.replace(source, target);
  }

  return displayName
    .replace(/-/g, ' ')
    .split(' ')
    .map((word) => (word.length > 2 ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(' ');
}

function formatCompactDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${remainingSeconds}s`;
  }
  return `${remainingSeconds}s`;
}

function getAvailabilityModelCandidates(modelName: string): Set<string> {
  const normalized = modelName.replace(/^models\//i, '').toLowerCase();
  const candidates = new Set([normalized]);

  if (
    normalized === GEMINI_PRO_COMBINED_MODEL_ID ||
    normalized === 'gemini-3.1-pro' ||
    normalized === 'gemini-3.1-pro-high' ||
    normalized === 'gemini-3-pro-high'
  ) {
    candidates.add('gemini-pro-agent');
    candidates.add('gemini-3.1-pro-low');
    candidates.add('gemini-3.1-pro-high');
    candidates.add('gemini-3.1-pro-preview');
    candidates.add('gemini-3-pro-preview');
  }

  if (normalized === 'gemini-3.5-flash') {
    candidates.add('gemini-3.5-flash-extra-low');
    candidates.add('gemini-3.5-flash-low');
    candidates.add('gemini-3-flash-agent');
  }

  if (normalized === 'gemini-4-argon') {
    candidates.add('gemini-4-argon-low');
    candidates.add('gemini-4-argon-medium');
    candidates.add('gemini-4-argon-high');
  }

  if (normalized === 'gemini-3.8-flash') {
    candidates.add('gemini-3.8-flash-low');
    candidates.add('gemini-3.8-flash-medium');
    candidates.add('gemini-3.8-flash-high');
  }

  if (normalized === 'gemini-3.7-flash') {
    candidates.add('gemini-3.7-flash-low');
    candidates.add('gemini-3.7-flash-medium');
    candidates.add('gemini-3.7-flash-high');
    candidates.add('gemini-3.7-flash-tiered');
    candidates.add('gemini-3.6-flash');
    candidates.add('gemini-3.6-flash-low');
    candidates.add('gemini-3.6-flash-medium');
    candidates.add('gemini-3.6-flash-high');
    candidates.add('gemini-3.6-flash-tiered');
  }

  if (normalized === 'gemini-3.1-flash-image' || normalized === 'gemini-3-flash-image') {
    candidates.add('gemini-3.1-flash-image');
    candidates.add('gemini-3-flash-image');
  }

  if (normalized === 'gemini-3-pro-image' || normalized === 'gemini-3.1-pro-image') {
    candidates.add('gemini-3-pro-image');
    candidates.add('gemini-3.1-pro-image');
  }

  return candidates;
}

function findModelAvailability(
  availabilityEntries: LiveModelAvailability[],
  accountId: string,
  modelName: string,
): LiveModelAvailability | undefined {
  const candidates = getAvailabilityModelCandidates(modelName);
  return availabilityEntries
    .filter(
      (entry) =>
        entry.accountId === accountId &&
        candidates.has(entry.modelId.replace(/^models\//i, '').toLowerCase()),
    )
    .sort((left, right) => right.detectedAt - left.detectedAt)[0];
}

function buildModelAvailabilityDisplay(
  availability: LiveModelAvailability,
  percentage: number,
  now: number,
  t: TranslateFn,
): ModelAvailabilityDisplay {
  const isLiveLimitActive = availability.unavailableUntil > now;
  const statusLabel = availability.status ? `HTTP ${availability.status}` : 'ERR';
  const reasonLabel =
    availability.reason === 'model_not_supported'
      ? t('cloud.card.liveLimitModelNotSupported', 'Model not supported')
      : availability.reason === 'model_forbidden'
        ? t('cloud.card.liveLimitModelForbidden', 'Model forbidden')
        : availability.reason === 'quota_exhausted'
          ? t('cloud.card.liveLimitQuotaExhausted', 'Quota exhausted')
          : availability.reason === 'capacity_exhausted'
            ? t('cloud.card.liveLimitCapacityExhausted', 'Server capacity exhausted (503)')
            : t('cloud.card.liveLimitRateLimited', 'Rate limited');
  const liveLimitTimingLabel = isLiveLimitActive
    ? t('cloud.card.liveLimitRemaining', '{{duration}} remaining', {
        duration: formatCompactDuration(availability.unavailableUntil - now),
      })
    : t('cloud.card.liveLimitDetectedAgo', 'detected {{duration}} ago', {
        duration: formatCompactDuration(now - availability.detectedAt),
      });
  const title = [
    isLiveLimitActive
      ? t(
          'cloud.card.liveLimitActiveTitle',
          'The live upstream endpoint is temporarily unavailable.',
        )
      : t(
          'cloud.card.liveLimitRecentTitle',
          'The live upstream endpoint recently returned an error.',
        ),
    `${statusLabel}: ${reasonLabel}.`,
    t('cloud.card.liveLimitQuotaSnapshot', 'The quota snapshot can still show {{percentage}}%.', {
      percentage,
    }),
    availability.message
      ? t('cloud.card.liveLimitMessage', 'Message: {{message}}', {
          message: availability.message,
        })
      : null,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    statusLabel,
    reasonLabel,
    liveLimitTimingLabel,
    isLiveLimitActive,
    title,
  };
}

interface BuildRowQuotaMetricsParams {
  accountId: string;
  quotaWindow: QuotaWindow;
  isMinimalMode: boolean;
  fiveHourHidden: boolean;
  effectiveWeeklyHidden: boolean;
  providerGroupingsEnabled: boolean;
  providerStats: ReturnType<ReturnType<typeof useProviderGrouping>['getAccountStats']> | null;
  mergedModelQuotas: Record<string, CloudQuotaModelInfo>;
  detailedGroups: ReturnType<typeof getVisibleAccountQuota>['groups'];
  accountGroups: ReturnType<typeof getVisibleAccountQuota>['accountGroups'];
  visibleWeeklyItems: ReturnType<typeof getVisibleAccountQuota>['weeklyItems'];
  modelAvailability: LiveModelAvailability[];
  quotaNow: number;
  now: number;
  t: TranslateFn;
}

function buildRowQuotaMetrics({
  accountId,
  quotaWindow,
  isMinimalMode,
  fiveHourHidden,
  effectiveWeeklyHidden,
  providerGroupingsEnabled,
  providerStats,
  mergedModelQuotas,
  detailedGroups,
  accountGroups,
  visibleWeeklyItems,
  modelAvailability,
  quotaNow,
  now,
  t,
}: BuildRowQuotaMetricsParams): {
  fiveHourMetrics: RowQuotaMetric[];
  weeklyMetrics: RowQuotaMetric[];
} {
  const fiveHourMetrics: RowQuotaMetric[] = [];
  const weeklyMetrics: RowQuotaMetric[] = [];
  const fiveHourShortLabel = t('cloud.quota-window.five-hours-short');
  const weeklyShortLabel = t('cloud.quota-window.compact-weekly-short');

  if (quotaWindow !== 'weekly' && !fiveHourHidden) {
    const useProviderSummary =
      providerGroupingsEnabled &&
      !isMinimalMode &&
      Boolean(providerStats && providerStats.visibleModels > 0);
    const modelQuotaItems: Array<{
      id: string;
      percentage: number;
      resetTime: string;
    }> = [];

    if (useProviderSummary && providerStats) {
      const overallLabel = t('settings.providerGroupings.overall');
      fiveHourMetrics.push({
        id: 'provider:overall',
        windowTag: fiveHourShortLabel,
        label: overallLabel,
        ariaLabel: overallLabel,
        percentage: providerStats.overallPercentage,
        title: overallLabel,
      });
      for (const provider of providerStats.providers) {
        if (provider.visibleModels.length === 0) {
          continue;
        }
        fiveHourMetrics.push({
          id: `provider:${provider.providerKey}`,
          windowTag: fiveHourShortLabel,
          label: provider.providerInfo.name,
          ariaLabel: provider.providerInfo.name,
          percentage: provider.avgPercentage,
          resetTime: provider.earliestReset ?? undefined,
          title: provider.providerInfo.name,
        });
      }
    } else {
      const sortedModels = Object.entries(mergedModelQuotas)
        .filter(
          ([modelName]) =>
            !isMinimalMode ||
            (modelName.includes('gemini') && !GEMINI_LEGACY_MODEL_PATTERN.test(modelName)) ||
            /claude|gpt/i.test(modelName),
        )
        .sort((a, b) => b[1].percentage - a[1].percentage);

      for (const [modelName, info] of sortedModels) {
        const displayLabel = formatModelDisplayName(modelName);
        const availability = findModelAvailability(modelAvailability, accountId, modelName);
        const availabilityDisplay = availability
          ? buildModelAvailabilityDisplay(availability, info.percentage, now, t)
          : undefined;
        modelQuotaItems.push({
          id: modelName,
          percentage: info.percentage,
          resetTime: info.resetTime,
        });
        fiveHourMetrics.push({
          id: `model:${modelName}`,
          windowTag: fiveHourShortLabel,
          label: displayLabel,
          ariaLabel: displayLabel,
          percentage: info.percentage,
          resetTime: info.resetTime,
          title: availabilityDisplay ? availabilityDisplay.title : modelName,
          availability: availabilityDisplay,
        });
      }
    }

    const filteredDetailedGroups = detailedGroups.filter(
      (group) => !isMinimalMode || isGeminiQuotaGroup(group) || isClaudeOrGptQuotaGroup(group),
    );
    for (const group of filteredDetailedGroups) {
      const nonWeeklyBuckets = group.buckets.filter((bucket) => !isWeeklyQuotaBucket(bucket));
      for (const bucket of nonWeeklyBuckets) {
        const limit = getDetailedQuotaLimit(bucket, group, accountGroups, quotaNow);
        const percentage = getFiveHourQuotaPercentage(limit, quotaNow);
        if (
          !useProviderSummary &&
          group.supported?.some((id) => {
            const familyId = getQuotaModelFamilyId(id);
            return modelQuotaItems.some(
              (item) =>
                (item.id === id || item.id === familyId) &&
                item.percentage === percentage &&
                item.resetTime === limit.reset_time,
            );
          })
        ) {
          continue;
        }
        const groupName = group.display_name.replace(/\s+models?$/i, '').trim();
        const baseLabel =
          nonWeeklyBuckets.length > 1 && bucket.display_name
            ? `${groupName} · ${bucket.display_name}`
            : groupName || bucket.display_name || t('cloud.card.quotaGroupUnknown');
        const label =
          limit === bucket
            ? baseLabel
            : t('cloud.card.quota-limited-by-weekly', { window: baseLabel });
        fiveHourMetrics.push({
          id: `group:${group.display_name}:${bucket.bucket_id}:${bucket.window}`,
          windowTag: fiveHourShortLabel,
          label,
          ariaLabel: label,
          percentage,
          resetTime: limit.reset_time,
          title: [label, ...(group.supported ?? [])].join('\n'),
        });
      }
    }
  }

  if (quotaWindow !== '5h' && !effectiveWeeklyHidden) {
    for (const item of visibleWeeklyItems) {
      const groupName = item.groupName || t('cloud.card.quotaGroupUnknown');
      const hasDuplicateGroupName = visibleWeeklyItems.some(
        (other) => other !== item && other.groupName === item.groupName,
      );
      const label = hasDuplicateGroupName ? `${groupName} · ${item.bucketLabel}` : groupName;
      weeklyMetrics.push({
        id: `weekly:${item.id}`,
        windowTag: weeklyShortLabel,
        label,
        ariaLabel: `${groupName}: ${item.bucketLabel}`,
        percentage: item.percentage,
        resetTime: item.resetTime,
        title: [label, ...(item.supported ?? [])].join('\n'),
      });
    }
  }

  return { fiveHourMetrics, weeklyMetrics };
}

interface AccountSwitchMenuProps {
  account: OrganizedCloudAccountView;
  size: 'xs' | 'sm';
  buttonClassName?: string;
  isSwitching?: boolean;
  isAccountDisabled: boolean;
  isLaunchingWorkspace: boolean;
  isDeleting?: boolean;
  onSwitch: (id: string, appTarget?: CloudSwitchTarget) => void;
  onLaunchIsolatedIde: () => void;
}

function AccountSwitchMenu({
  account,
  size,
  buttonClassName,
  isSwitching,
  isAccountDisabled,
  isLaunchingWorkspace,
  isDeleting,
  onSwitch,
  onLaunchIsolatedIde,
}: AccountSwitchMenuProps) {
  const { t } = useTranslation();

  return (
    <div className="relative shrink-0">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-description={account.email}
            variant="secondary"
            size={size}
            className={cn(
              size === 'sm'
                ? 'h-7 cursor-pointer gap-1.5 px-2.5 text-xs font-semibold'
                : 'cursor-pointer has-[>svg]:px-3',
              buttonClassName,
            )}
          >
            {isSwitching ? (
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Power className="h-3 w-3" aria-hidden="true" />
            )}
            {t('cloud.card.use')}
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="animate-in fade-in zoom-in-95 w-72 max-w-[calc(100vw-2rem)] duration-100"
        >
          <DropdownMenuLabel className="text-muted-foreground px-2 py-1.5 text-xs tracking-wider uppercase">
            {t('cloud.card.switch-target')}
          </DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => onSwitch(account.id)}
            disabled={isSwitching || isAccountDisabled || account.is_active_classic}
            className="flex cursor-pointer items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Power className="text-primary h-3.5 w-3.5" />
              <span>{t('account.switchToAntigravity', 'Switch to Antigravity')}</span>
            </span>
            {account.is_active_classic && (
              <Badge className="h-4 border-none bg-green-500/20 px-1 text-xs font-semibold text-green-600 hover:bg-green-500/20">
                {t('cloud.card.active')}
              </Badge>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onSwitch(account.id, 'ide')}
            disabled={isSwitching || isAccountDisabled || account.is_active_ide}
            className="flex cursor-pointer items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Repeat2 className="text-primary h-3.5 w-3.5" />
              <span>{t('account.switchToIde', 'Switch to Antigravity IDE')}</span>
            </span>
            {account.is_active_ide && (
              <Badge className="bg-success-soft text-success hover:bg-success-soft h-4 border-none px-1 text-xs font-semibold">
                {t('cloud.card.active')}
              </Badge>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onSwitch(account.id, 'agy')}
            disabled={isSwitching || isAccountDisabled}
            className="flex cursor-pointer items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Terminal className="text-primary h-3.5 w-3.5" />
              <span>{t('cloud.card.switch-to-agy')}</span>
            </span>
            {account.is_active_agy && (
              <Badge className="h-4 border-none bg-emerald-500/20 px-1 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/20">
                {t('cloud.card.active')}
              </Badge>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onSwitch(account.id, 'acp')}
            disabled={isSwitching || isAccountDisabled}
            className="flex cursor-pointer items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <Plug className="text-primary h-3.5 w-3.5" />
              <span>{t('cloud.card.switch-to-acp')}</span>
            </span>
            {account.is_active_acp && (
              <Badge className="h-4 border-none bg-emerald-500/20 px-1 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/20">
                {t('cloud.card.active')}
              </Badge>
            )}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={onLaunchIsolatedIde}
            disabled={isLaunchingWorkspace || isDeleting || isSwitching || isAccountDisabled}
            className="flex cursor-pointer items-center justify-between"
          >
            <span className="flex items-center gap-2">
              {isLaunchingWorkspace ? (
                <RefreshCw className="text-primary h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Boxes className="text-primary h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{t('account.launchIsolatedIde', 'Launch Isolated IDE')}</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

interface CloudAccountCardProps {
  account: OrganizedCloudAccountView;
  presentation?: CloudAccountCardPresentation;
  quotaWindow?: QuotaWindow;
  quotaGroupVisibility?: QuotaGroupVisibility;
  isMinimalMode?: boolean;
  onRefresh: (id: string) => void;
  onDelete: (id: string) => void;
  onSwitch: (id: string, appTarget?: CloudSwitchTarget) => void;
  onManageIdentity: (id: string) => void;
  onLaunchIsolatedIde?: (id: string) => Promise<void> | void;
  launchWorkspaceAction?: (accountId: string) => Promise<{ pid: number }>;
  toast?: ReturnType<typeof useToast>['toast'];
  isSelected?: boolean;
  onToggleSelection?: (id: string, selected: boolean) => void;
  isRefreshing?: boolean;
  isDeleting?: boolean;
  isSwitching?: boolean;
  recommendations?: readonly ManualAccountRecommendationEvidence[];
}

export function CloudAccountCard({
  account,
  presentation = 'card',
  quotaWindow = 'both',
  quotaGroupVisibility = DEFAULT_QUOTA_GROUP_VISIBILITY,
  isMinimalMode = false,
  onRefresh,
  onDelete,
  onSwitch,
  onManageIdentity,
  onLaunchIsolatedIde,
  launchWorkspaceAction,
  toast: customToast,
  isSelected = false,
  onToggleSelection,
  isRefreshing,
  isDeleting,
  isSwitching,
  recommendations,
}: CloudAccountCardProps) {
  const { t, i18n } = useTranslation();
  const { toast: defaultToast } = useToast();
  const toast = customToast ?? defaultToast;
  const isLaunchingRef = useRef(false);
  const [isLaunchingWorkspace, setIsLaunchingWorkspace] = useState(false);
  const [isDetailsExpanded, setIsDetailsExpanded] = useState(false);
  const detailsRegionId = useId();

  async function handleLaunchIsolatedIde() {
    if (isLaunchingRef.current || isLaunchingWorkspace || isDeleting || isSwitching) return;
    isLaunchingRef.current = true;
    setIsLaunchingWorkspace(true);
    try {
      if (onLaunchIsolatedIde) {
        await onLaunchIsolatedIde(account.id);
      } else {
        await (launchWorkspaceAction ?? launchWorkspaceForAccount)(account.id);
      }
      toast({
        title: t('account.launchIsolatedIdeSuccess', 'Isolated IDE Launched'),
        description: t(
          'account.launchIsolatedIdeSuccessDesc',
          'Launched isolated IDE instance for {{name}}',
          { name: account.name || account.email || 'Workspace' },
        ),
      });
    } catch (error) {
      toast({
        error,
        title: t('account.launchIsolatedIdeError', 'Launch Failed'),
        description: getLocalizedErrorMessage(error, t),
        variant: 'destructive',
      });
    } finally {
      isLaunchingRef.current = false;
      setIsLaunchingWorkspace(false);
    }
  }

  const validationLink = useOpenAccountValidationLink();
  const { config, saveConfig } = useAppConfig();
  const {
    enabled: providerGroupingsEnabled,
    getAccountStats,
    isProviderCollapsed,
    toggleProviderCollapse,
  } = useProviderGrouping();
  const modelAvailability = useAccountModelAvailability(account.id);

  function formatQuotaLabel(percentage: number) {
    if (percentage === 0) {
      return t('cloud.card.rateLimitedQuota');
    }
    return `${percentage}%`;
  }

  function formatResetTimeLabelText(resetTime?: string) {
    return formatResetTimeLabel(resetTime, {
      prefix: t('cloud.card.resetPrefix'),
      unknown: t('cloud.card.resetUnknown'),
    });
  }

  function formatResetTimeTitleText(resetTime?: string) {
    return formatResetTimeTitle(resetTime, t('cloud.card.resetTime'));
  }

  const allModelEntries = eligibleQuotaModelEntries(account.quota);
  const boundaries = quotaBoundaries(account.quota);
  const quotaNow = useQuotaResetClock(boundaries, boundaries.join('|'));
  const availabilityBoundaries = modelAvailability.flatMap((entry) => {
    const date = new Date(entry.unavailableUntil);
    return Number.isFinite(date.getTime()) ? [date.toISOString()] : [];
  });
  const availabilityRevision = modelAvailability
    .map((entry) => `${entry.modelId}:${entry.detectedAt}:${entry.unavailableUntil}`)
    .join('|');
  const availabilityNow = useQuotaResetClock(availabilityBoundaries, availabilityRevision);

  const {
    models: mergedModelQuotas,
    providerModels,
    groups: detailedGroups,
    accountGroups,
    cycleGroups,
    estimatedCycles,
    weeklyItems: weeklyQuotaItems,
    fiveHourHidden,
    weeklyHidden,
  } = getVisibleAccountQuota(
    account.quota,
    config?.model_visibility ?? {},
    quotaGroupVisibility,
    quotaNow,
  );

  const geminiModels = Object.entries(mergedModelQuotas)
    .filter(([name]) => name.includes('gemini') && !GEMINI_LEGACY_MODEL_PATTERN.test(name))
    .sort((a, b) => b[1].percentage - a[1].percentage);

  const claudeModels = Object.entries(mergedModelQuotas)
    .filter(([name]) => /claude|gpt/i.test(name))
    .sort((a, b) => b[1].percentage - a[1].percentage);

  const hasVisibleQuotaModels = geminiModels.length > 0 || claudeModels.length > 0;
  const hasDetailedQuota = detailedGroups.some((group) =>
    group.buckets.some((bucket) => !isWeeklyQuotaBucket(bucket)),
  );

  function renderQuotaModelGroup(title: string, models: ModelQuotaEntry[]) {
    if (models.length === 0) return null;
    return (
      <div
        key={title}
        className="grid min-w-0 gap-y-1 @min-[480px]/details:grid-cols-2 @min-[480px]/details:gap-x-3"
      >
        <div className="col-span-full flex items-center gap-1.5 px-2 py-1">
          <span className="text-muted-foreground/70 text-xs leading-5 font-medium tracking-[0.02em] uppercase">
            {title}
          </span>
          <div className="bg-border/50 h-px flex-1" />
        </div>
        {models.map(([modelName, info]) => {
          const availability = findModelAvailability(modelAvailability, account.id, modelName);
          const availabilityDisplay = availability
            ? buildModelAvailabilityDisplay(availability, info.percentage, availabilityNow, t)
            : null;
          const isLiveLimitActive = Boolean(availabilityDisplay?.isLiveLimitActive);
          return (
            <div
              key={modelName}
              className={cn(
                'group/item hover:bg-muted/60 hover:border-border/60 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-md border border-transparent px-3 py-2 text-sm transition-all @min-[480px]/details:grid-cols-1 @min-[480px]/details:gap-1 [@media(max-width:760px)]:gap-2',
                availabilityDisplay &&
                  'border-amber-400/60 bg-amber-50/70 ring-1 ring-amber-400/20 dark:border-amber-500/60 dark:bg-amber-950/25',
                isLiveLimitActive &&
                  'border-rose-400/70 bg-rose-50/80 ring-rose-400/25 dark:border-rose-500/70 dark:bg-rose-950/30',
              )}
              title={availabilityDisplay ? availabilityDisplay.title : modelName}
            >
              <div className="min-w-0">
                <span
                  className={cn(
                    'text-foreground flex min-w-0 items-center gap-1 truncate font-medium',
                    availabilityDisplay && 'text-amber-700 dark:text-amber-300',
                    isLiveLimitActive && 'text-rose-700 dark:text-rose-300',
                  )}
                >
                  {availabilityDisplay && (
                    <TriangleAlert
                      className={cn(
                        'size-3 shrink-0 text-amber-500',
                        isLiveLimitActive && 'text-rose-500',
                      )}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{formatModelDisplayName(modelName)}</span>
                </span>
                {availabilityDisplay && (
                  <span
                    className={cn(
                      'mt-0.5 block truncate text-xs leading-tight text-amber-700/80 dark:text-amber-300/80',
                      isLiveLimitActive && 'text-rose-700/80 dark:text-rose-300/80',
                    )}
                  >
                    {availabilityDisplay.reasonLabel} · {availabilityDisplay.liveLimitTimingLabel}
                  </span>
                )}
              </div>
              <div className="flex flex-col items-end gap-1 @min-[480px]/details:flex-row @min-[480px]/details:flex-wrap @min-[480px]/details:items-center @min-[480px]/details:justify-between">
                <span
                  className="text-muted-foreground text-xs leading-5"
                  title={formatResetTimeTitleText(info.resetTime)}
                >
                  {formatResetTimeLabelText(info.resetTime)}
                </span>
                <div className="flex items-baseline gap-1">
                  {availabilityDisplay && (
                    <span
                      className={cn(
                        'rounded bg-amber-500/15 px-1 py-px font-mono text-xs leading-5 font-medium text-amber-700 dark:text-amber-300',
                        isLiveLimitActive && 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                      )}
                    >
                      {availabilityDisplay.statusLabel}
                    </span>
                  )}
                  <span
                    className={cn(
                      'font-mono text-xs leading-5 font-medium',
                      availabilityDisplay
                        ? isLiveLimitActive
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-amber-700 dark:text-amber-300'
                        : getQuotaTextColorClass(info.percentage),
                    )}
                  >
                    {info.percentage}%
                  </span>
                  <div className="bg-muted/70 h-1.5 w-20 overflow-hidden rounded-full [@media(max-width:760px)]:w-12">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${getQuotaBarColorClass(info.percentage)}`}
                      style={{ width: `${clampQuotaPercentage(info.percentage)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const emptyQuotaState = (
    <div className="text-muted-foreground flex flex-col items-center justify-center py-4">
      <Box className="mb-2 h-8 w-8 opacity-20" />
      <span className="text-xs">{t('cloud.card.noQuota')}</span>
    </div>
  );

  const providerStats = providerGroupingsEnabled
    ? getAccountStats({
        ...account,
        quota: account.quota ? { ...account.quota, models: providerModels } : undefined,
      })
    : null;
  const overallQuotaBar =
    providerStats && providerStats.visibleModels > 0 ? (
      <div className="bg-muted/40 flex items-center justify-between rounded-lg px-3 py-1.5 text-xs">
        <span className="font-medium">{t('settings.providerGroupings.overall')}</span>
        <div className="flex items-center gap-2">
          <span
            className={`font-mono font-bold ${getQuotaTextColorClass(providerStats.overallPercentage)}`}
          >
            {formatQuotaLabel(providerStats.overallPercentage)}
          </span>
          <div className="bg-muted h-1.5 w-16 overflow-hidden rounded-full">
            <div
              className={`h-full rounded-full transition-all duration-300 ${getQuotaBarColorClass(providerStats.overallPercentage)}`}
              style={{
                width: `${clampQuotaPercentage(providerStats.overallPercentage)}%`,
              }}
            />
          </div>
        </div>
      </div>
    ) : null;

  const providerGroupedQuotaSection =
    providerStats && providerStats.visibleModels > 0 ? (
      <>
        {overallQuotaBar}

        <div className="mt-3 space-y-2">
          {providerStats.providers.map((group) => (
            <ProviderGroup
              key={group.providerKey}
              stats={group}
              isCollapsed={isProviderCollapsed(account.id, group.providerKey)}
              onToggleCollapse={() => toggleProviderCollapse(account.id, group.providerKey)}
              getQuotaTextColorClass={getQuotaTextColorClass}
              getQuotaBarColorClass={getQuotaBarColorClass}
              formatQuotaLabel={formatQuotaLabel}
              formatResetTimeLabel={formatResetTimeLabelText}
              formatResetTimeTitle={formatResetTimeTitleText}
              leftLabel={t('cloud.card.left')}
            />
          ))}
        </div>
      </>
    ) : (
      emptyQuotaState
    );

  const aiCredits = account.quota?.ai_credits;
  const shouldShowAiCredits =
    !!aiCredits && Number.isFinite(aiCredits.credits) && aiCredits.credits >= 0;

  const validationBlockedStatusLabel = getCloudAccountBlockedStatusLabel(account, t);
  const isAccountDisabled =
    account.status_reason === 'service_disabled' || Boolean(account.health?.service_disabled);

  // Minimal mode keeps the row compact. Opening the details dialog must reveal
  // the complete snapshot so the "more quota metrics" count remains truthful.
  const showMinimalQuota = isMinimalMode && !isDetailsExpanded;
  const visibleWeeklyItems = showMinimalQuota
    ? weeklyQuotaItems.filter(
        (item) => isGeminiWeeklyQuotaItem(item) || isClaudeOrGptWeeklyQuotaItem(item),
      )
    : weeklyQuotaItems;
  const effectiveWeeklyHidden = showMinimalQuota ? false : weeklyHidden;

  function renderModelVisibilityDropdown(buttonSizeClassName: string) {
    if (allModelEntries.length === 0) {
      return null;
    }
    const hiddenCount = allModelEntries.filter(
      ([modelName]) => config?.model_visibility?.[modelName] === false,
    ).length;

    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={cn('hover:bg-muted cursor-pointer rounded-full', buttonSizeClassName)}
          >
            {hiddenCount > 0 ? (
              <EyeOff className="text-muted-foreground h-4 w-4" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
            <span className="sr-only">{t('cloud.card.modelVisibility')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64" align="end">
          <DropdownMenuLabel>{t('cloud.card.modelVisibility')}</DropdownMenuLabel>
          <div className="max-h-64 overflow-auto px-2 py-1">
            {allModelEntries.map(([modelName]) => {
              const isVisible = config?.model_visibility?.[modelName] !== false;
              return (
                <DropdownMenuItem
                  key={modelName}
                  onSelect={(e) => e.preventDefault()}
                  className="flex cursor-pointer items-center gap-2"
                >
                  <Checkbox
                    checked={isVisible}
                    onCheckedChange={(checked) => {
                      if (config) {
                        const newVisibility = { ...config.model_visibility };
                        newVisibility[modelName] = checked as boolean;
                        saveConfig({ ...config, model_visibility: newVisibility });
                      }
                    }}
                  />
                  <span className="truncate text-xs" title={modelName}>
                    {formatModelDisplayName(modelName)}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function renderActionIconButtons() {
    return (
      <div className="flex shrink-0 items-center gap-1">
        <TooltipProvider>
          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-xs"
                className="hover:bg-muted cursor-pointer border-transparent bg-transparent hover:border-transparent"
                onClick={() => onRefresh(account.id)}
                aria-label={t('cloud.card.refresh')}
                disabled={isRefreshing}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="text-xs">{t('cloud.card.refresh')}</TooltipContent>
          </Tooltip>

          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-xs"
                className="hover:bg-muted cursor-pointer border-transparent bg-transparent hover:border-transparent"
                onClick={() => onManageIdentity(account.id)}
                aria-label={t('cloud.card.identityProfile')}
              >
                <Fingerprint className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="text-xs">{t('cloud.card.identityProfile')}</TooltipContent>
          </Tooltip>

          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-xs"
                className="hover:bg-muted cursor-pointer border-transparent bg-transparent hover:border-transparent"
                onClick={handleLaunchIsolatedIde}
                aria-label={t('account.launchIsolatedIde', 'Launch Isolated IDE')}
                disabled={isLaunchingWorkspace || isDeleting || isSwitching || isAccountDisabled}
                aria-busy={isLaunchingWorkspace}
              >
                {isLaunchingWorkspace ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent className="text-xs">
              {t('account.launchIsolatedIde', 'Launch Isolated IDE')}
            </TooltipContent>
          </Tooltip>

          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-xs"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive cursor-pointer border-transparent bg-transparent hover:border-transparent"
                onClick={() => onDelete(account.id)}
                aria-label={t('cloud.card.delete')}
                disabled={isDeleting}
              >
                <Trash className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="text-xs">{t('cloud.card.delete')}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    );
  }

  function renderSecondaryDialogs() {
    return (
      <>
        {account.provider === 'google' && (
          <>
            {canShowManualWarmup(account, t) && (
              <ManualWarmupDialog accountId={account.id} email={account.email} />
            )}
            <CloudAccountProjectIdDialog accountId={account.id} email={account.email} />
          </>
        )}
        <CloudAccountProxyDialog
          accountId={account.id}
          configured={account.proxy_configured}
          proxyPriority={account.proxy_priority ?? 50}
          proxyPriorityOverrides={account.proxy_priority_overrides}
          proxyEnabled={account.proxy_enabled !== false}
        />
      </>
    );
  }

  function renderRecoveryControls(inlineVerification = false) {
    return (
      <>
        {!inlineVerification && validationBlockedStatusLabel && (
          <span className="text-destructive bg-destructive/10 border-destructive/20 rounded border px-1.5 py-0.5 text-xs font-semibold">
            {validationBlockedStatusLabel}
          </span>
        )}
        {account.client_verification && (
          <ClientVerification
            accountId={account.id}
            hasLink={account.client_verification.has_link}
          />
        )}
        {!inlineVerification && account.health?.validation?.has_verification_link && (
          <CopyVerificationLink accountId={account.id} />
        )}
        {!inlineVerification && account.health?.validation?.has_verification_link && (
          <Button
            variant="destructive"
            size="sm"
            className="h-6 gap-1 px-2 text-xs"
            disabled={validationLink.isPending}
            aria-busy={validationLink.isRechecking}
            onClick={() => validationLink.open(account.id)}
          >
            {validationLink.isRechecking ? (
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            )}
            {validationLink.isRechecking
              ? t('cloud.card.client-verification.rechecking')
              : t('cloud.card.completeValidation')}
          </Button>
        )}
        {account.health?.service_disabled?.has_appeal_link &&
          account.health.service_disabled.appeal_url && (
            <Button
              variant="destructive"
              size="sm"
              className="h-6 gap-1 px-2 text-xs"
              onClick={() => window.open(account.health?.service_disabled?.appeal_url, '_blank')}
            >
              <ExternalLink className="h-3 w-3" />
              {t('cloud.card.submitAppeal')}
            </Button>
          )}
        {account.health?.service_disabled && <ClearServiceDisabledDialog accountId={account.id} />}
      </>
    );
  }

  const fullQuotaContent = isAccountDisabled ? (
    <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border p-3 text-xs">
      {t('cloud.card.serviceBlockedNotice')}
    </div>
  ) : (
    <div className="space-y-2">
      <AccountQuotaWindowSections
        quotaWindow={quotaWindow}
        weeklyItems={visibleWeeklyItems}
        fiveHourHidden={fiveHourHidden}
        weeklyHidden={effectiveWeeklyHidden}
        hasQuotaSummary={account.quota?.quota_groups !== undefined}
        fiveHourContent={
          showMinimalQuota ? (
            <>
              {overallQuotaBar}
              <DetailedQuotaDisplay
                groups={detailedGroups.filter(
                  (group) => isGeminiQuotaGroup(group) || isClaudeOrGptQuotaGroup(group),
                )}
                sourceGroups={accountGroups}
              />
              {!overallQuotaBar &&
              detailedGroups.filter(
                (group) => isGeminiQuotaGroup(group) || isClaudeOrGptQuotaGroup(group),
              ).length === 0
                ? emptyQuotaState
                : null}
            </>
          ) : (
            <>
              {providerGroupingsEnabled ? (
                <>
                  {providerGroupedQuotaSection}
                  {!providerGroupedQuotaSection && !hasDetailedQuota ? emptyQuotaState : null}
                </>
              ) : hasVisibleQuotaModels ? (
                <div className="space-y-3">
                  {renderQuotaModelGroup(t('cloud.card.groupGoogleGemini'), geminiModels)}
                  <div className="pt-1" />
                  {renderQuotaModelGroup(
                    claudeModels.some(([id]) => /gpt/i.test(id))
                      ? t('cloud.card.third-party-models')
                      : t('cloud.card.groupAnthropicClaude'),
                    claudeModels,
                  )}
                </div>
              ) : hasDetailedQuota ? null : (
                emptyQuotaState
              )}
              <DetailedQuotaDisplay groups={detailedGroups} sourceGroups={accountGroups} />
            </>
          )
        }
      />
      <AccountQuotaCreditNotice credits={aiCredits} />
      <AccountQuotaRefreshNotice
        refreshStatus={account.quota?.subscription_status?.refresh_status}
      />
      <CurrentCycleUsage accountId={account.id} groups={cycleGroups} estimated={estimatedCycles} />
    </div>
  );

  if (presentation === 'row') {
    const { fiveHourMetrics, weeklyMetrics } = buildRowQuotaMetrics({
      accountId: account.id,
      quotaWindow,
      isMinimalMode,
      fiveHourHidden,
      effectiveWeeklyHidden,
      providerGroupingsEnabled,
      providerStats,
      mergedModelQuotas,
      detailedGroups,
      accountGroups,
      visibleWeeklyItems,
      modelAvailability,
      quotaNow,
      now: availabilityNow,
      t,
    });
    const allRowMetrics = [...fiveHourMetrics, ...weeklyMetrics];
    const rowMetrics =
      quotaWindow === 'both'
        ? [...fiveHourMetrics.slice(0, 2), ...weeklyMetrics.slice(0, 1)]
        : allRowMetrics.slice(0, 3);
    const hiddenRowMetricCount = Math.max(0, allRowMetrics.length - rowMetrics.length);
    const lastUsedLabel = `${t('cloud.card.last-used-row')} · ${formatAccountLastUsed(account.last_used, i18n?.language ?? 'en')}`;
    const inlineVerification =
      !isAccountDisabled &&
      getCloudAccountHealthBlockKind(account.health) === 'validation' &&
      Boolean(account.health?.validation?.has_verification_link);
    const failed = account.quota?.subscription_status?.refresh_status === 'failed';
    const showHistory = inlineVerification && failed && rowMetrics.length > 0;
    const recovery = inlineVerification && (
      <AccountRowRecovery
        failed={failed}
        actions={
          <>
            {validationLink.isRechecking && (
              <span
                role="status"
                className="text-muted-foreground inline-flex h-7 items-center gap-1.5 px-2 text-xs"
              >
                <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
                {t('cloud.card.client-verification.rechecking')}
              </span>
            )}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={validationLink.isPending}
              aria-busy={validationLink.isRechecking}
              onClick={() => validationLink.open(account.id)}
            >
              {validationLink.isRechecking ? (
                <RefreshCw className="animate-spin" aria-hidden="true" />
              ) : (
                <ExternalLink aria-hidden="true" />
              )}
              {validationLink.isRechecking
                ? t('cloud.card.client-verification.rechecking')
                : t('cloud.card.verify-now')}
            </Button>
            <CopyVerificationLink accountId={account.id} />
          </>
        }
      />
    );
    const besideWeekly =
      inlineVerification &&
      quotaWindow === 'both' &&
      fiveHourMetrics.length === 0 &&
      weeklyMetrics.length > 0;
    const hasMissingFiveHour =
      quotaWindow !== 'weekly' && !fiveHourHidden && fiveHourMetrics.length === 0;
    const hasMissingWeekly =
      quotaWindow !== '5h' && !effectiveWeeklyHidden && weeklyMetrics.length === 0;

    return (
      <div
        data-slot="cloud-account-card"
        data-presentation="row"
        data-selected={isSelected ? 'true' : undefined}
        data-expanded={isDetailsExpanded ? 'true' : undefined}
        role="article"
        aria-label={account.email}
        className={cn(
          'group bg-card hover:bg-muted/35 relative transition-colors duration-150',
          isSelected
            ? 'bg-primary/[0.07] hover:bg-primary/[0.1] before:bg-primary before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[3px]'
            : isDetailsExpanded && 'bg-muted/20',
        )}
      >
        <div className={cn('grid items-center gap-y-2 py-3', CLOUD_ACCOUNT_AUTO_ROW_GRID_CLASS)}>
          <div className="flex min-w-0 items-start gap-2">
            {onToggleSelection && (
              <div className="flex shrink-0 items-center pt-1">
                <Checkbox
                  checked={isSelected}
                  aria-label={account.email}
                  onCheckedChange={(checked) => onToggleSelection(account.id, checked as boolean)}
                  className="h-4 w-4"
                />
              </div>
            )}
            {account.avatar_url ? (
              <img
                src={account.avatar_url}
                alt={account.name || ''}
                className="bg-muted mt-0.5 h-6 w-6 shrink-0 rounded-full border @[600px]:@max-[960px]:hidden"
              />
            ) : (
              <div className="bg-muted text-muted-foreground mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold @[600px]:@max-[960px]:hidden">
                {account.name?.[0]?.toUpperCase() || 'A'}
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
                <span className="text-foreground min-w-0 truncate text-sm leading-5 font-semibold">
                  {account.name || t('cloud.card.unknown')}
                </span>
                <Badge
                  variant={
                    account.status === 'rate_limited' ||
                    account.status === 'expired' ||
                    isAccountDisabled
                      ? 'destructive'
                      : 'outline'
                  }
                  className="h-[18px] shrink-0 rounded-sm px-1.5 py-0 text-[11px] leading-none font-medium tracking-normal"
                >
                  {account.provider.toUpperCase()}
                </Badge>
                <AccountTierBadge
                  account={account}
                  unknownLabel={t('cloud.tierFilter.unknown')}
                  className="h-[18px] max-w-24 rounded-sm px-1.5 py-0 text-[11px] leading-none font-medium tracking-normal"
                />
                {account.proxy_configured && (
                  <span className="text-primary bg-primary/10 border-primary/20 inline-flex h-[18px] shrink-0 items-center rounded-sm border px-1.5 py-0 text-[11px] leading-none font-medium">
                    Proxy
                  </span>
                )}
              </div>
              <div
                className="text-muted-foreground truncate font-mono text-xs leading-4"
                title={account.email}
              >
                {account.email}
              </div>
              {(account.organization || (shouldShowAiCredits && aiCredits)) && (
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
                  {account.organization && (
                    <CloudAccountOrganizationLabels organization={account.organization} />
                  )}
                  {shouldShowAiCredits && aiCredits && (
                    <span className="text-muted-foreground text-xs leading-4 font-medium tabular-nums">
                      {t('cloud.card.aiCreditsValue', {
                        amount: formatAiCreditsAmount(aiCredits.credits),
                      })}
                      {aiCredits.expiryDate && (
                        <span className="opacity-75">
                          {' '}
                          ·{' '}
                          {t('cloud.card.creditsExpiry', {
                            date: formatCreditsExpiry(aiCredits.expiryDate),
                          })}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              )}
              <WeeklyBoostBadge id={account.id} />
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {inlineVerification && (
                <span className="inline-flex items-center gap-1 rounded-md bg-orange-50 px-1.5 py-0.5 text-xs font-medium text-orange-800 dark:bg-orange-950 dark:text-orange-200">
                  <ShieldAlert className="size-3.5" aria-hidden="true" />
                  {t('cloud.card.verification-pending')}
                </span>
              )}
              <CloudAccountClientStatus account={account} className="mt-0" />
            </div>
            {(recommendations?.length ||
              validationBlockedStatusLabel ||
              account.client_verification ||
              account.health?.validation?.has_verification_link ||
              (account.health?.service_disabled?.has_appeal_link &&
                account.health.service_disabled.appeal_url) ||
              account.health?.service_disabled) && (
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {recommendations?.map((recommendation) => (
                  <ManualRecommendationEvidence
                    key={recommendation.family}
                    recommendation={recommendation}
                    className="min-h-5 border-transparent bg-transparent px-0 py-0 text-left text-[11px] leading-4 font-medium tracking-normal"
                  />
                ))}
                {renderRecoveryControls(inlineVerification)}
              </div>
            )}
            <span
              title={lastUsedLabel}
              className="text-muted-foreground truncate text-[11px] leading-4"
            >
              {lastUsedLabel}
            </span>
          </div>

          <div className="@container min-w-0 space-y-1">
            {isAccountDisabled ? (
              <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border px-2.5 py-1.5 text-xs">
                {t('cloud.card.serviceBlockedNotice')}
              </div>
            ) : (
              <>
                {!besideWeekly && recovery}
                {rowMetrics.length > 0 && (
                  <div
                    className={cn(
                      'grid grid-cols-1 items-center gap-x-3 gap-y-1.5',
                      besideWeekly && '@[238px]:grid-cols-2',
                      rowMetrics.length > 1 && '@[220px]:grid-cols-2',
                      quotaWindow !== 'both' && rowMetrics.length === 3 && '@[348px]:grid-cols-3',
                    )}
                  >
                    {besideWeekly && <div className="min-w-0 @[348px]:col-span-2">{recovery}</div>}
                    {rowMetrics.map((metric) => {
                      const isLiveLimitActive = Boolean(metric.availability?.isLiveLimitActive);
                      const hasAvailability = Boolean(metric.availability);
                      return (
                        <div
                          key={metric.id}
                          className={cn(
                            'min-w-0 space-y-1',
                            quotaWindow === 'both' &&
                              fiveHourMetrics.length > 0 &&
                              weeklyMetrics.includes(metric) &&
                              '@[348px]:col-span-2',
                          )}
                          title={metric.title || metric.label}
                        >
                          <div className="flex min-w-0 flex-col gap-1 text-xs leading-4">
                            <div className="flex min-w-0 items-center gap-1">
                              <span
                                className={cn(
                                  'text-muted-foreground bg-muted/70 shrink-0 rounded px-1 py-px text-[10px] leading-3.5 font-medium',
                                  besideWeekly && '@[238px]:sr-only',
                                )}
                              >
                                {metric.windowTag}
                              </span>
                              {hasAvailability && (
                                <TriangleAlert
                                  className={cn(
                                    'size-3 shrink-0 text-amber-500',
                                    isLiveLimitActive && 'text-rose-500',
                                  )}
                                  aria-hidden="true"
                                />
                              )}
                              <span
                                title={metric.label}
                                className={cn(
                                  'text-muted-foreground min-w-0 truncate text-[11px]',
                                  hasAvailability && 'text-amber-700 dark:text-amber-300',
                                  isLiveLimitActive && 'text-rose-700 dark:text-rose-300',
                                )}
                              >
                                {metric.label}
                              </span>
                              {showHistory && metric === rowMetrics[0] && (
                                <button
                                  type="button"
                                  className="bg-muted text-muted-foreground hover:text-foreground ml-auto inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[11px]"
                                  title={t('account-evidence.subscription-failed')}
                                  aria-haspopup="dialog"
                                  onClick={() => setIsDetailsExpanded(true)}
                                >
                                  <History aria-hidden="true" className="size-3" />
                                  {t('cloud.card.record-history')}
                                </button>
                              )}
                            </div>
                            <div className="flex min-w-0 flex-wrap items-center gap-1">
                              {metric.availability && (
                                <span
                                  className={cn(
                                    'shrink-0 rounded bg-amber-500/15 px-1 font-mono text-[10px] leading-3.5 font-medium text-amber-700 dark:text-amber-300',
                                    isLiveLimitActive &&
                                      'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                                  )}
                                >
                                  {metric.availability.statusLabel}
                                </span>
                              )}
                              <span
                                className={cn(
                                  'shrink-0 font-mono text-xs leading-4 font-semibold tabular-nums',
                                  hasAvailability
                                    ? isLiveLimitActive
                                      ? 'text-rose-700 dark:text-rose-300'
                                      : 'text-amber-700 dark:text-amber-300'
                                    : showHistory
                                      ? 'text-muted-foreground'
                                      : getQuotaTextColorClass(metric.percentage),
                                )}
                              >
                                {metric.percentage}%
                              </span>
                              {metric.resetTime !== undefined && (
                                <span
                                  className="text-muted-foreground ml-auto min-w-0 truncate text-[11px] leading-3.5 tabular-nums"
                                  title={formatResetTimeTitleText(metric.resetTime)}
                                >
                                  {formatResetTimeLabelText(metric.resetTime)}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <div
                              role="progressbar"
                              aria-label={metric.ariaLabel}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={clampQuotaPercentage(metric.percentage)}
                              className="bg-muted h-1 min-w-5 flex-1 overflow-hidden rounded-full"
                            >
                              <div
                                className={cn(
                                  'h-full rounded-full transition-all duration-150',
                                  showHistory && !hasAvailability
                                    ? 'bg-[repeating-linear-gradient(120deg,#9fa5af_0_3px,#c8ccd2_3px_5px)]'
                                    : getQuotaStatus(metric.percentage) === 'high'
                                      ? 'bg-primary'
                                      : getQuotaBarColorClass(metric.percentage),
                                )}
                                style={{ width: `${clampQuotaPercentage(metric.percentage)}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {(hasMissingFiveHour || hasMissingWeekly) && (
                  <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-4">
                    {hasMissingFiveHour && <span>{t('cloud.card.noQuota')}</span>}
                    {hasMissingWeekly && <span>{t('cloud.quota-window.no-weekly-quota')}</span>}
                  </div>
                )}
                {hiddenRowMetricCount > 0 && (
                  <button
                    type="button"
                    className="text-primary hover:text-primary/80 text-left text-[11px] leading-4 font-medium transition-colors"
                    onClick={() => setIsDetailsExpanded(true)}
                  >
                    {t('cloud.card.moreQuotaMetrics', { count: hiddenRowMetricCount })}
                  </button>
                )}
                <AccountQuotaCreditNotice credits={aiCredits} />
                {!inlineVerification && (
                  <AccountQuotaRefreshNotice
                    refreshStatus={account.quota?.subscription_status?.refresh_status}
                  />
                )}
              </>
            )}
          </div>

          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1">
            <AccountSwitchMenu
              account={account}
              size="xs"
              buttonClassName="border-border bg-card h-7 gap-1 border px-2 text-xs font-medium shadow-none [&>.lucide-power]:hidden"
              isSwitching={isSwitching}
              isAccountDisabled={isAccountDisabled}
              isLaunchingWorkspace={isLaunchingWorkspace}
              isDeleting={isDeleting}
              onSwitch={onSwitch}
              onLaunchIsolatedIde={handleLaunchIsolatedIde}
            />

            <Button
              type="button"
              variant={isDetailsExpanded ? 'outline' : 'ghost'}
              size="xs"
              aria-expanded={isDetailsExpanded}
              aria-haspopup="dialog"
              aria-controls={isDetailsExpanded ? detailsRegionId : undefined}
              aria-description={account.email}
              onClick={() => setIsDetailsExpanded((prev) => !prev)}
              className={cn(
                'h-7 shrink-0 cursor-pointer gap-1 px-1 text-xs font-medium @[600px]:@max-[960px]:[&_svg]:hidden',
                isDetailsExpanded
                  ? 'border-primary/35 bg-primary/10 text-foreground hover:bg-primary/15'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/80',
              )}
            >
              <span>{t('action.details')}</span>
              <ChevronDown
                className={cn(
                  'h-3 w-3 transition-transform duration-150',
                  isDetailsExpanded && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:bg-muted/80 hover:text-foreground h-7 w-6 shrink-0 cursor-pointer rounded-md @[760px]:w-7"
                  aria-label={`${t('cloud.card.actions')} ${account.email}`}
                >
                  <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>{t('cloud.card.actions')}</DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => onRefresh(account.id)}
                  disabled={isRefreshing}
                  className="cursor-pointer"
                >
                  <RefreshCw className={cn('mr-2 h-4 w-4', isRefreshing && 'animate-spin')} />
                  {t('cloud.card.refresh')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onManageIdentity(account.id)}
                  className="cursor-pointer"
                >
                  <Fingerprint className="mr-2 h-4 w-4" />
                  {t('cloud.card.identityProfile')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={handleLaunchIsolatedIde}
                  disabled={isLaunchingWorkspace || isDeleting || isSwitching || isAccountDisabled}
                  className="cursor-pointer"
                >
                  {isLaunchingWorkspace ? (
                    <RefreshCw className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Boxes className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  {t('account.launchIsolatedIde', 'Launch Isolated IDE')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setIsDetailsExpanded((prev) => !prev)}
                  className="cursor-pointer"
                >
                  <ChevronDown
                    className={cn(
                      'mr-2 h-4 w-4 transition-transform duration-150',
                      isDetailsExpanded && 'rotate-180',
                    )}
                    aria-hidden="true"
                  />
                  {t('action.details')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => onDelete(account.id)}
                  disabled={isDeleting}
                  className="text-destructive focus:text-destructive cursor-pointer"
                >
                  <Trash className="mr-2 h-4 w-4" />
                  {t('cloud.card.delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <Dialog open={isDetailsExpanded} onOpenChange={setIsDetailsExpanded}>
          <DialogContent
            id={detailsRegionId}
            data-slot="cloud-account-row-details"
            overlayClassName="bg-transparent dark:bg-black/20"
            onOpenAutoFocus={(event) => {
              const content = event.currentTarget as HTMLElement;
              event.preventDefault();
              requestAnimationFrame(() => {
                content.querySelector<HTMLButtonElement>('button')?.focus();
              });
            }}
            className="data-[state=open]:slide-in-from-right-6 data-[state=closed]:slide-out-to-right-6 @container/details inset-y-0 right-0 left-auto flex h-dvh max-h-dvh w-full max-w-[min(680px,calc(100vw-44px))] translate-x-0 translate-y-0 flex-col gap-3.5 rounded-none border-0 border-l p-5"
          >
            <DialogTitle className="pr-8 text-base wrap-anywhere">
              {account.name || t('action.details')}
            </DialogTitle>
            <div className="border-border/60 flex flex-wrap items-center justify-between gap-2 border-b pb-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <DialogDescription className="text-foreground font-mono text-xs break-all select-all">
                  {account.email}
                </DialogDescription>
                <span className="text-muted-foreground text-xs">
                  {t('cloud.card.used')}{' '}
                  {formatAccountLastUsed(account.last_used, i18n?.language ?? 'en')}
                </span>
                {account.proxy_configured && (
                  <span className="text-primary bg-primary/10 border-primary/20 rounded-full border px-1.5 py-0.5 text-xs font-semibold">
                    Proxy
                  </span>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {renderModelVisibilityDropdown('h-7 w-7')}
                {renderActionIconButtons()}
                <div className="border-border/60 flex items-center gap-1.5 border-l pl-1.5">
                  {renderSecondaryDialogs()}
                </div>
              </div>
            </div>
            {fullQuotaContent}
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  return (
    <Card
      data-slot="cloud-account-card"
      data-presentation="card"
      role="article"
      aria-label={account.email}
      className={`group bg-card hover:border-primary/30 border-border @container/card relative flex h-full flex-col overflow-hidden rounded-lg border shadow-none ${isSelected ? 'ring-primary border-primary/50 ring-2' : ''}`}
    >
      <CardHeader className="relative flex flex-row items-center gap-3 space-y-0 border-0 px-5 pt-5 pb-3 @max-[410px]/card:flex-wrap @max-[410px]/card:gap-2 @max-[410px]/card:px-4">
        {onToggleSelection && (
          <div className="flex shrink-0 items-center">
            <Checkbox
              checked={isSelected}
              aria-label={account.email}
              onCheckedChange={(checked) => onToggleSelection(account.id, checked as boolean)}
              className="h-4 w-4"
            />
          </div>
        )}

        {account.avatar_url ? (
          <img
            src={account.avatar_url}
            alt={account.name || ''}
            className="bg-muted h-10 w-10 shrink-0 rounded-full border"
          />
        ) : (
          <div className="bg-muted text-muted-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-full border font-bold">
            {account.name?.[0]?.toUpperCase() || 'A'}
          </div>
        )}
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-3 [@media(max-width:760px)]:block">
          <CardTitle
            title={account.name || account.email}
            className="col-start-1 row-start-1 truncate"
          >
            {account.name || t('cloud.card.unknown')}
          </CardTitle>
          <CardDescription
            title={account.email}
            className="text-muted-foreground col-start-1 row-start-2 m-0 truncate text-xs"
          >
            {account.email}
          </CardDescription>

          <WeeklyBoostBadge id={account.id} />
          <CloudAccountClientStatus
            account={account}
            className="col-start-2 row-span-2 row-start-1 m-0 self-center"
          />
          {account.organization && (
            <div className="col-span-full mt-1">
              <CloudAccountOrganizationLabels organization={account.organization} />
            </div>
          )}

          {shouldShowAiCredits && aiCredits && (
            <div className="text-muted-foreground col-span-full mt-1 flex items-center gap-1 text-xs font-medium">
              <span>
                {t('cloud.card.aiCreditsValue', {
                  amount: formatAiCreditsAmount(aiCredits.credits),
                })}
              </span>
              {aiCredits.expiryDate && (
                <span className="text-muted-foreground opacity-70">
                  ·{' '}
                  {t('cloud.card.creditsExpiry', {
                    date: formatCreditsExpiry(aiCredits.expiryDate),
                  })}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 @max-[410px]/card:basis-full @max-[410px]/card:justify-end">
          <AccountSwitchMenu
            account={account}
            size="xs"
            isSwitching={isSwitching}
            isAccountDisabled={isAccountDisabled}
            isLaunchingWorkspace={isLaunchingWorkspace}
            isDeleting={isDeleting}
            onSwitch={onSwitch}
            onLaunchIsolatedIde={handleLaunchIsolatedIde}
          />
          {renderModelVisibilityDropdown('h-8 w-8')}
        </div>
      </CardHeader>

      <CardContent className="flex-1 px-5 pt-0 pb-5 [@media(max-width:760px)]:px-4">
        <div className="border-border/60 mb-3 flex min-w-0 flex-wrap items-center gap-1.5 border-b pb-3">
          <Badge
            variant={
              account.status === 'rate_limited' || account.status === 'expired' || isAccountDisabled
                ? 'destructive'
                : 'outline'
            }
            className="min-h-6 rounded-sm px-2 py-0 text-xs leading-[22px] font-medium tracking-normal"
          >
            {account.provider.toUpperCase()}
          </Badge>
          <AccountTierBadge
            account={account}
            unknownLabel={t('cloud.tierFilter.unknown')}
            className="min-h-6 rounded-sm px-2 py-0 text-xs leading-[22px] font-medium tracking-normal"
          />
          {recommendations?.map((recommendation) => (
            <ManualRecommendationEvidence
              key={recommendation.family}
              recommendation={recommendation}
              className="min-h-6 rounded-sm px-2 py-0 text-xs leading-[22px] font-medium tracking-normal"
            />
          ))}

          {renderRecoveryControls()}
        </div>

        {fullQuotaContent}
      </CardContent>

      <CardFooter className="bg-muted/10 mt-auto flex min-h-14 shrink-0 items-center justify-between gap-3 overflow-visible border-t px-5 py-3 @max-[410px]/card:flex-col @max-[410px]/card:items-stretch @max-[410px]/card:gap-1 @max-[410px]/card:px-4">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <span className="text-muted-foreground truncate text-xs">
            {t('cloud.card.used')}{' '}
            {formatAccountLastUsed(account.last_used, i18n?.language ?? 'en')}
          </span>
          {account.proxy_configured && (
            <span className="text-primary bg-primary/10 border-primary/20 origin-right scale-90 rounded-full border px-1.5 py-0.5 text-xs font-semibold">
              Proxy
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 @max-[410px]/card:flex-wrap @max-[410px]/card:justify-between">
          {renderActionIconButtons()}
          {renderSecondaryDialogs()}
        </div>
      </CardFooter>
    </Card>
  );
}

interface CompactCloudAccountCardProps {
  account: OrganizedCloudAccountView;
  quotaWindow?: QuotaWindow;
  quotaGroupVisibility?: QuotaGroupVisibility;
  isMinimalMode?: boolean;
  onRefresh: (id: string) => void;
  onDelete: (id: string) => void;
  onSwitch: (id: string, appTarget?: CloudSwitchTarget) => void;
  onManageIdentity: (id: string) => void;
  onLaunchIsolatedIde?: (id: string) => Promise<void> | void;
  launchWorkspaceAction?: (accountId: string) => Promise<{ pid: number }>;
  toast?: ReturnType<typeof useToast>['toast'];
  isRefreshing?: boolean;
  isDeleting?: boolean;
  isSwitching?: boolean;
  switchingTarget?: CloudSwitchTarget;
  recommendations?: readonly ManualAccountRecommendationEvidence[];
}

export function CompactCloudAccountCard({
  account,
  quotaWindow = 'both',
  quotaGroupVisibility = DEFAULT_QUOTA_GROUP_VISIBILITY,
  isMinimalMode = false,
  onRefresh,
  onDelete,
  onSwitch,
  onManageIdentity,
  onLaunchIsolatedIde,
  launchWorkspaceAction,
  toast: customToast,
  isRefreshing,
  isDeleting,
  isSwitching,
  recommendations,
}: CompactCloudAccountCardProps) {
  const { t } = useTranslation();
  const { toast: defaultToast } = useToast();
  const toast = customToast ?? defaultToast;
  const isLaunchingRef = useRef(false);
  const [isLaunchingWorkspace, setIsLaunchingWorkspace] = useState(false);

  async function handleLaunchIsolatedIde() {
    if (isLaunchingRef.current || isLaunchingWorkspace || isDeleting || isSwitching) return;
    isLaunchingRef.current = true;
    setIsLaunchingWorkspace(true);
    try {
      if (onLaunchIsolatedIde) {
        await onLaunchIsolatedIde(account.id);
      } else {
        await (launchWorkspaceAction ?? launchWorkspaceForAccount)(account.id);
      }
      toast({
        title: t('account.launchIsolatedIdeSuccess', 'Isolated IDE Launched'),
        description: t(
          'account.launchIsolatedIdeSuccessDesc',
          'Launched isolated IDE instance for {{name}}',
          { name: account.name || account.email || 'Workspace' },
        ),
      });
    } catch (error) {
      toast({
        error,
        title: t('account.launchIsolatedIdeError', 'Launch Failed'),
        description: getLocalizedErrorMessage(error, t),
        variant: 'destructive',
      });
    } finally {
      isLaunchingRef.current = false;
      setIsLaunchingWorkspace(false);
    }
  }

  const validationLink = useOpenAccountValidationLink();
  const { config } = useAppConfig();
  const boundaries = quotaBoundaries(account.quota);
  const quotaNow = useQuotaResetClock(boundaries, boundaries.join('|'));

  const {
    models: mergedModelQuotas,
    groups: detailedGroups,
    accountGroups,
    cycleGroups,
    estimatedCycles,
    weeklyItems: weeklyQuotaItems,
    fiveHourHidden,
    weeklyHidden,
  } = getVisibleAccountQuota(
    account.quota,
    config?.model_visibility ?? {},
    quotaGroupVisibility,
    quotaNow,
  );

  const modelQuotaItems = Object.entries(mergedModelQuotas)
    .filter(
      ([modelName]) =>
        !isMinimalMode ||
        (modelName.includes('gemini') && !GEMINI_LEGACY_MODEL_PATTERN.test(modelName)) ||
        /claude|gpt/i.test(modelName),
    )
    .sort((a, b) => b[1].percentage - a[1].percentage)
    .map(([modelName, info]) => ({
      id: modelName,
      label: formatModelDisplayName(modelName),
      percentage: info.percentage,
      resetTime: info.resetTime,
    }));

  const nonWeeklyGroupItems: CompactModelQuotaItem[] = detailedGroups
    .filter(
      (group) => !isMinimalMode || isGeminiQuotaGroup(group) || isClaudeOrGptQuotaGroup(group),
    )
    .flatMap((group) => {
      const nonWeeklyBuckets = group.buckets.filter((bucket) => !isWeeklyQuotaBucket(bucket));
      return nonWeeklyBuckets.flatMap((bucket) => {
        const limit = getDetailedQuotaLimit(bucket, group, accountGroups, quotaNow);
        const percentage = getFiveHourQuotaPercentage(limit, quotaNow);
        if (
          group.supported.some((id) =>
            modelQuotaItems.some(
              (item) =>
                item.id === id &&
                item.percentage === percentage &&
                item.resetTime === limit.reset_time,
            ),
          )
        ) {
          return [];
        }
        const groupName = group.display_name.replace(/\s+models?$/i, '').trim();
        const label =
          nonWeeklyBuckets.length > 1 && bucket.display_name
            ? `${groupName} · ${bucket.display_name}`
            : groupName || bucket.display_name || t('cloud.card.quotaGroupUnknown');
        return {
          id: `${group.display_name}:${bucket.bucket_id}:${bucket.window}`,
          label:
            limit === bucket ? label : t('cloud.card.quota-limited-by-weekly', { window: label }),
          percentage,
          supported: group.supported,
          resetTime: limit.reset_time,
        };
      });
    })
    .sort((a, b) => b.percentage - a.percentage);

  const compactQuotaItems = [...modelQuotaItems, ...nonWeeklyGroupItems];

  const aiCredits = account.quota?.ai_credits;
  const shouldShowAiCredits =
    !!aiCredits && Number.isFinite(aiCredits.credits) && aiCredits.credits >= 0;

  const validationBlockedStatusLabel = getCloudAccountBlockedStatusLabel(account, t);
  const isAccountDisabled =
    account.status_reason === 'service_disabled' || Boolean(account.health?.service_disabled);

  return (
    <div
      role="article"
      aria-label={account.email}
      className="group bg-card hover:border-primary/40 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 transition-all duration-200"
    >
      {account.avatar_url ? (
        <img
          src={account.avatar_url}
          alt={account.name || ''}
          className="bg-muted mt-1 h-7 w-7 shrink-0 self-start rounded-full border"
        />
      ) : (
        <div className="bg-primary/10 text-primary mt-1 flex h-7 w-7 shrink-0 items-center justify-center self-start rounded-full border text-xs font-semibold">
          {account.name?.[0]?.toUpperCase() || 'A'}
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 truncate text-sm font-semibold">
            {account.name || t('cloud.card.unknown')}
          </span>
          <Badge
            variant={
              account.status === 'rate_limited' || account.status === 'expired' || isAccountDisabled
                ? 'destructive'
                : 'outline'
            }
            className="shrink-0 text-xs"
          >
            {account.provider.toUpperCase()}
          </Badge>
          <AccountTierBadge
            account={account}
            unknownLabel={t('cloud.tierFilter.unknown')}
            className="h-4 max-w-24 px-1 text-xs"
          />
        </div>

        <div className="text-muted-foreground truncate text-xs" title={account.email}>
          {account.email}
        </div>
        <WeeklyBoostBadge id={account.id} />
        <CloudAccountClientStatus account={account} />
        <CloudAccountOrganizationLabels organization={account.organization} />

        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
          {validationBlockedStatusLabel && (
            <span className="text-destructive shrink-0 font-medium">
              {validationBlockedStatusLabel}
            </span>
          )}
          {account.client_verification && (
            <ClientVerification
              accountId={account.id}
              hasLink={account.client_verification.has_link}
            />
          )}
          {account.health?.validation?.has_verification_link && (
            <CopyVerificationLink accountId={account.id} />
          )}
          {account.health?.validation?.has_verification_link && (
            <button
              type="button"
              className="text-destructive inline-flex shrink-0 items-center gap-1 text-xs font-semibold"
              disabled={validationLink.isPending}
              aria-busy={validationLink.isRechecking}
              onClick={() => validationLink.open(account.id)}
            >
              {validationLink.isRechecking ? (
                <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              )}
              {validationLink.isRechecking
                ? t('cloud.card.client-verification.rechecking')
                : t('cloud.card.completeValidation')}
            </button>
          )}
          {account.health?.service_disabled?.has_appeal_link &&
            account.health.service_disabled.appeal_url && (
              <button
                type="button"
                className="text-destructive inline-flex shrink-0 items-center gap-1 text-xs font-semibold hover:underline"
                onClick={() => window.open(account.health?.service_disabled?.appeal_url, '_blank')}
              >
                <ExternalLink className="h-3 w-3" />
                {t('cloud.card.submitAppeal')}
              </button>
            )}
          {account.health?.service_disabled && (
            <ClearServiceDisabledDialog accountId={account.id} />
          )}

          {shouldShowAiCredits && aiCredits && (
            <span className="text-muted-foreground shrink-0">
              {t('cloud.card.aiCreditsValue', {
                amount: formatAiCreditsAmount(aiCredits.credits),
              })}
              {aiCredits.expiryDate && (
                <span className="text-muted-foreground">
                  {' '}
                  ·{' '}
                  {t('cloud.card.creditsExpiry', {
                    date: formatCreditsExpiry(aiCredits.expiryDate),
                  })}
                </span>
              )}
            </span>
          )}
        </div>

        {isAccountDisabled ? (
          <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border px-2.5 py-1 text-xs">
            {t('cloud.card.serviceBlockedNotice')}
          </div>
        ) : (
          <>
            <AccountQuotaWindowSections
              quotaWindow={quotaWindow}
              weeklyItems={
                isMinimalMode
                  ? weeklyQuotaItems.filter(
                      (item) => isGeminiWeeklyQuotaItem(item) || isClaudeOrGptWeeklyQuotaItem(item),
                    )
                  : weeklyQuotaItems
              }
              fiveHourHidden={fiveHourHidden}
              weeklyHidden={isMinimalMode ? false : weeklyHidden}
              hasQuotaSummary={account.quota?.quota_groups !== undefined}
              variant="compact"
              fiveHourContent={<CompactModelQuotaDisplay items={compactQuotaItems} />}
            />
            <AccountQuotaCreditNotice credits={aiCredits} />
            <AccountQuotaRefreshNotice
              refreshStatus={account.quota?.subscription_status?.refresh_status}
            />
            <CurrentCycleUsage
              accountId={account.id}
              groups={cycleGroups}
              estimated={estimatedCycles}
              compact
            />
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <AccountSwitchMenu
          account={account}
          size="sm"
          isSwitching={isSwitching}
          isAccountDisabled={isAccountDisabled}
          isLaunchingWorkspace={isLaunchingWorkspace}
          isDeleting={isDeleting}
          onSwitch={onSwitch}
          onLaunchIsolatedIde={handleLaunchIsolatedIde}
        />

        {account.provider === 'google' && (
          <>
            {canShowManualWarmup(account, t) && (
              <ManualWarmupDialog accountId={account.id} email={account.email} />
            )}
            <CloudAccountProjectIdDialog accountId={account.id} email={account.email} />
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-7 w-7 cursor-pointer rounded-full">
              <MoreVertical className="h-3.5 w-3.5" />
              <span className="sr-only">
                {t('cloud.card.actions')} {account.email}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{t('cloud.card.actions')}</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => onRefresh(account.id)} disabled={isRefreshing}>
              <RefreshCw className="mr-2 h-4 w-4" />
              {t('cloud.card.refresh')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={handleLaunchIsolatedIde}
              disabled={isLaunchingWorkspace || isDeleting || isSwitching || isAccountDisabled}
            >
              {isLaunchingWorkspace ? (
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Boxes className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {t('account.launchIsolatedIde', 'Launch Isolated IDE')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onManageIdentity(account.id)}>
              <Fingerprint className="mr-2 h-4 w-4" />
              {t('cloud.card.identityProfile')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => onDelete(account.id)}
              className="text-destructive focus:text-destructive"
              disabled={isDeleting}
            >
              <Trash className="mr-2 h-4 w-4" />
              {t('cloud.card.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {recommendations?.length ? (
        <div className="flex min-w-0 basis-full flex-wrap gap-1.5">
          {recommendations.map((recommendation) => (
            <ManualRecommendationEvidence
              key={recommendation.family}
              recommendation={recommendation}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function getQuotaTextColorClass(percentage: number) {
  const quotaStatus = getQuotaStatus(percentage);
  return QUOTA_TEXT_COLOR_CLASS_BY_STATUS[quotaStatus];
}

function getQuotaBarColorClass(percentage: number) {
  const quotaStatus = getQuotaStatus(percentage);
  return QUOTA_BAR_COLOR_CLASS_BY_STATUS[quotaStatus];
}
