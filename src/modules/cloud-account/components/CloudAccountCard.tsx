import { ClientVerification, CopyVerificationLink } from './ClientVerification';
import { WeeklyBoostBadge } from './WeeklyBoostPanel';
import type { CloudQuotaModelInfo } from '@/modules/cloud-account/types';
import type { OrganizedCloudAccountView } from '../cloud-account-organization.schema';
import { CloudAccountOrganizationLabels } from './CloudAccountOrganization';
import { Button } from '@/components/ui/button';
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
import { useState, useRef } from 'react';
import { useAccountModelAvailability } from '../hooks/useAccountModelAvailability';
import { ipc } from '@/ipc/manager';
import { CloudAccountProxyDialog } from '@/modules/cloud-account/components/CloudAccountProxyDialog';
import { ManualWarmupDialog } from './ManualWarmupDialog';
import { CloudAccountProjectIdDialog } from '@/modules/cloud-account/components/CloudAccountProjectIdDialog';
import { getCloudAccountBlockedStatusLabel } from '@/modules/cloud-account/utils/accountValidationStatus';
import type { CloudSwitchTarget } from '@/shared/platform/antigravityAppTarget';
import { AccountTierBadge } from '@/modules/cloud-account/components/AccountTierBadge';
import { CloudAccountClientStatus } from './CloudAccountClientStatus';
import {
  DEFAULT_QUOTA_GROUP_VISIBILITY,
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

interface CloudAccountCardProps {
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
  isSelected?: boolean;
  onToggleSelection?: (id: string, selected: boolean) => void;
  isRefreshing?: boolean;
  isDeleting?: boolean;
  isSwitching?: boolean;
  recommendations?: readonly ManualAccountRecommendationEvidence[];
}

export function CloudAccountCard({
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

  const allModelEntries = Object.entries(account.quota?.models || {}) as ModelQuotaEntry[];
  const boundaries = quotaBoundaries(account.quota);
  const quotaNow = useQuotaResetClock(boundaries, boundaries.join('|'));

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
      <div key={title} className="space-y-1">
        <div className="flex items-center gap-1.5 px-2 py-1">
          <span className="text-muted-foreground/70 text-xs leading-5 font-medium tracking-[0.02em] uppercase">
            {title}
          </span>
          <div className="bg-border/50 h-px flex-1" />
        </div>
        {models.map(([modelName, info]) => {
          const availability = findModelAvailability(modelAvailability, account.id, modelName);
          const now = Date.now();
          const isLiveLimitActive = !!availability && availability.unavailableUntil > now;
          const statusLabel = availability?.status ? `HTTP ${availability.status}` : 'ERR';
          const reasonLabel =
            availability?.reason === 'model_not_supported'
              ? t('cloud.card.liveLimitModelNotSupported', 'Model not supported')
              : availability?.reason === 'model_forbidden'
                ? t('cloud.card.liveLimitModelForbidden', 'Model forbidden')
                : availability?.reason === 'quota_exhausted'
                  ? t('cloud.card.liveLimitQuotaExhausted', 'Quota exhausted')
                  : availability?.reason === 'capacity_exhausted'
                    ? t('cloud.card.liveLimitCapacityExhausted', 'Server capacity exhausted (503)')
                    : t('cloud.card.liveLimitRateLimited', 'Rate limited');
          const liveLimitTimingLabel = availability
            ? isLiveLimitActive
              ? t('cloud.card.liveLimitRemaining', '{{duration}} remaining', {
                  duration: formatCompactDuration(availability.unavailableUntil - now),
                })
              : t('cloud.card.liveLimitDetectedAgo', 'detected {{duration}} ago', {
                  duration: formatCompactDuration(now - availability.detectedAt),
                })
            : null;
          const availabilityTitle = availability
            ? [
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
                t(
                  'cloud.card.liveLimitQuotaSnapshot',
                  'The quota snapshot can still show {{percentage}}%.',
                  { percentage: info.percentage },
                ),
                availability.message
                  ? t('cloud.card.liveLimitMessage', 'Message: {{message}}', {
                      message: availability.message,
                    })
                  : null,
              ]
                .filter(Boolean)
                .join(' ')
            : modelName;
          return (
            <div
              key={modelName}
              className={cn(
                'group/item hover:bg-muted/60 hover:border-border/60 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-md border border-transparent px-3 py-2 text-sm transition-all [@media(max-width:760px)]:gap-2',
                availability &&
                  'border-amber-400/60 bg-amber-50/70 ring-1 ring-amber-400/20 dark:border-amber-500/60 dark:bg-amber-950/25',
                isLiveLimitActive &&
                  'border-rose-400/70 bg-rose-50/80 ring-rose-400/25 dark:border-rose-500/70 dark:bg-rose-950/30',
              )}
              title={availabilityTitle}
            >
              <div className="min-w-0">
                <span
                  className={cn(
                    'text-foreground flex min-w-0 items-center gap-1 truncate font-medium',
                    availability && 'text-amber-700 dark:text-amber-300',
                    isLiveLimitActive && 'text-rose-700 dark:text-rose-300',
                  )}
                >
                  {availability && (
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
                {availability && liveLimitTimingLabel && (
                  <span
                    className={cn(
                      'mt-0.5 block truncate text-xs leading-tight text-amber-700/80 dark:text-amber-300/80',
                      isLiveLimitActive && 'text-rose-700/80 dark:text-rose-300/80',
                    )}
                  >
                    {reasonLabel} · {liveLimitTimingLabel}
                  </span>
                )}
              </div>
              <div className="flex flex-col items-end gap-1">
                <span
                  className="text-muted-foreground text-xs leading-5"
                  title={formatResetTimeTitleText(info.resetTime)}
                >
                  {formatResetTimeLabelText(info.resetTime)}
                </span>
                <div className="flex items-baseline gap-1">
                  {availability && (
                    <span
                      className={cn(
                        'rounded bg-amber-500/15 px-1 py-px font-mono text-xs leading-5 font-medium text-amber-700 dark:text-amber-300',
                        isLiveLimitActive && 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                      )}
                    >
                      {statusLabel}
                    </span>
                  )}
                  <span
                    className={cn(
                      'font-mono text-xs leading-5 font-medium',
                      availability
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

  return (
    <Card
      data-slot="cloud-account-card"
      role="article"
      aria-label={account.email}
      className={`group bg-card hover:border-primary/30 border-border relative flex h-full flex-col overflow-hidden rounded-lg border shadow-none ${isSelected ? 'ring-primary border-primary/50 ring-2' : ''}`}
    >
      <CardHeader className="relative flex flex-row items-center gap-3 space-y-0 border-0 px-5 pt-5 pb-3 [@media(max-width:760px)]:px-4">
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
          <CardTitle className="col-start-1 row-start-1 truncate">
            {account.name || t('cloud.card.unknown')}
          </CardTitle>
          <CardDescription className="text-muted-foreground col-start-1 row-start-2 m-0 truncate text-xs">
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

        {allModelEntries.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="hover:bg-muted h-8 w-8 cursor-pointer rounded-full"
              >
                {(() => {
                  const hiddenCount = allModelEntries.filter(
                    ([modelName]) => config?.model_visibility?.[modelName] === false,
                  ).length;
                  return hiddenCount > 0 ? (
                    <EyeOff className="text-muted-foreground h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  );
                })()}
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
        )}
      </CardHeader>

      <CardContent className="flex-1 px-5 pt-0 pb-5 [@media(max-width:760px)]:px-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge
              variant={
                account.status === 'rate_limited' ||
                account.status === 'expired' ||
                isAccountDisabled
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

            {validationBlockedStatusLabel && (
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
            {account.health?.validation?.has_verification_link && (
              <CopyVerificationLink accountId={account.id} />
            )}
            {account.health?.validation?.has_verification_link && (
              <Button
                variant="destructive"
                size="sm"
                className="h-6 gap-1 px-2 text-xs"
                disabled={validationLink.isPending}
                onClick={() => validationLink.open(account.id)}
              >
                <ExternalLink className="h-3 w-3" />
                {t('cloud.card.completeValidation')}
              </Button>
            )}
            {account.health?.service_disabled?.has_appeal_link &&
              account.health.service_disabled.appeal_url && (
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-6 gap-1 px-2 text-xs"
                  onClick={() =>
                    window.open(account.health?.service_disabled?.appeal_url, '_blank')
                  }
                >
                  <ExternalLink className="h-3 w-3" />
                  {t('cloud.card.submitAppeal')}
                </Button>
              )}
            {account.health?.service_disabled && (
              <ClearServiceDisabledDialog accountId={account.id} />
            )}
          </div>

          <div className="relative shrink-0">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  aria-description={account.email}
                  variant="secondary"
                  size="xs"
                  className="cursor-pointer has-[>svg]:px-3"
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
                  onClick={handleLaunchIsolatedIde}
                  disabled={isLaunchingWorkspace || isDeleting || isSwitching || isAccountDisabled}
                  className="flex cursor-pointer items-center justify-between"
                >
                  <span className="flex items-center gap-2">
                    {isLaunchingWorkspace ? (
                      <RefreshCw
                        className="text-primary h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Boxes className="text-primary h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{t('account.launchIsolatedIde', 'Launch Isolated IDE')}</span>
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {isAccountDisabled ? (
          <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border p-3 text-xs">
            {t('cloud.card.serviceBlockedNotice')}
          </div>
        ) : (
          <div className="space-y-2">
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
              fiveHourContent={
                isMinimalMode ? (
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
            <CurrentCycleUsage
              accountId={account.id}
              groups={cycleGroups}
              estimated={estimatedCycles}
            />
          </div>
        )}
      </CardContent>

      <CardFooter className="bg-muted/10 mt-auto flex min-h-14 shrink-0 items-center justify-between gap-3 overflow-visible border-t px-5 py-3 [@media(max-width:760px)]:flex-wrap [@media(max-width:760px)]:px-4">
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

        <div className="flex shrink-0 items-center gap-2 [@media(max-width:760px)]:ml-auto">
          {/* Action Icons group with Tooltips */}
          <div className="flex shrink-0 items-center gap-1">
            <TooltipProvider>
              {/* Refresh Button */}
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

              {/* Profile Button */}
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
                <TooltipContent className="text-xs">
                  {t('cloud.card.identityProfile')}
                </TooltipContent>
              </Tooltip>

              {/* Launch Isolated IDE Button */}
              <Tooltip delayDuration={300}>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon-xs"
                    className="hover:bg-muted cursor-pointer border-transparent bg-transparent hover:border-transparent"
                    onClick={handleLaunchIsolatedIde}
                    aria-label={t('account.launchIsolatedIde', 'Launch Isolated IDE')}
                    disabled={
                      isLaunchingWorkspace || isDeleting || isSwitching || isAccountDisabled
                    }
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

              {/* Delete Button */}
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

          {account.provider === 'google' && (
            <>
              {account.proxy_enabled !== false &&
                !validationBlockedStatusLabel &&
                !isAccountDisabled && (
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
              onClick={() => validationLink.open(account.id)}
            >
              <ExternalLink className="h-3 w-3" />
              {t('cloud.card.completeValidation')}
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
        <div className="relative">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="secondary"
                size="sm"
                aria-description={account.email}
                className="h-7 cursor-pointer gap-1.5 px-2.5 text-xs font-semibold"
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
            <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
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
                onClick={handleLaunchIsolatedIde}
                disabled={isLaunchingWorkspace || isDeleting || isSwitching || isAccountDisabled}
                className="flex cursor-pointer items-center justify-between"
              >
                <span className="flex items-center gap-2">
                  {isLaunchingWorkspace ? (
                    <RefreshCw
                      className="text-primary h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Boxes className="text-primary h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{t('account.launchIsolatedIde', 'Launch Isolated IDE')}</span>
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {account.provider === 'google' && (
          <>
            {account.proxy_enabled !== false &&
              !validationBlockedStatusLabel &&
              !isAccountDisabled && (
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
