import { isSupportedQuotaDisplayModel } from '../utils/quota-group-visibility';
import { normalizeQuotaModelId } from '../utils/quota-group-model-membership';
import { Badge } from '@/components/ui/badge';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import { cn } from '@/shared/ui/utils';
import { useTranslation } from 'react-i18next';
import { CircleAlert, Sparkles } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { formatObservationTime } from '../utils/quota-evidence';
import {
  ACCOUNT_TIER_UNKNOWN_KEY,
  formatAccountTierLabel,
  getAccountTierKey,
} from '@/modules/cloud-account/utils/account-tier-filter';

const DEFAULT_TIER_BADGE_CLASS = 'bg-muted text-foreground hover:bg-muted';

interface AccountTierBadgeProps {
  account: CloudAccountView;
  unknownLabel: string;
  className?: string;
}

const FLAGSHIP_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'minimal']);

function flagshipName(model: string) {
  if (/^gemini-pro-orchestrator(?:-|$)/.test(model)) {
    return 'Orchestrator';
  }
  const separator = model.lastIndexOf('-');
  const family = FLAGSHIP_EFFORTS.has(model.slice(separator + 1))
    ? model.slice(0, separator)
    : model;
  switch (family) {
    case 'gemini-4-argon':
      return 'Argon';
    case 'gemini-4-carbon':
      return 'Carbon';
    case 'gemini-4-neon':
      return 'Neon';
  }
}

function flagshipNames(account: CloudAccountView) {
  const names = new Set<string>();
  for (const key of account.quota?.official_model_ids ?? Object.keys(account.quota?.models ?? {})) {
    if (!isSupportedQuotaDisplayModel(key)) {
      continue;
    }
    const model = normalizeQuotaModelId(key);
    const name = flagshipName(model);
    if (name) {
      names.add(name);
    }
  }
  return [...names].sort().join(', ');
}

export function AccountTierBadge({ account, unknownLabel, className }: AccountTierBadgeProps) {
  const { t } = useTranslation();
  const tierKey = getAccountTierKey(account);
  const status = account.quota?.subscription_status;
  if (tierKey === ACCOUNT_TIER_UNKNOWN_KEY && !status) {
    return null;
  }
  const tierLabel =
    tierKey === ACCOUNT_TIER_UNKNOWN_KEY
      ? unknownLabel
      : formatAccountTierLabel(account.quota?.subscription_tier);
  const statusKey =
    status?.refresh_status === 'failed'
      ? tierKey === ACCOUNT_TIER_UNKNOWN_KEY
        ? 'subscription-unavailable'
        : 'subscription-failed'
      : status?.observation_status === 'unrecognized'
        ? 'subscription-unrecognized'
        : status?.observation_status === 'missing'
          ? 'subscription-missing'
          : status?.observation_status === 'known'
            ? 'subscription-observed'
            : 'subscription-unknown';
  const message = t(`account-evidence.${statusKey}`);
  const observed = formatObservationTime(status?.observed_at);
  const observedMessage = t('account-evidence.observed-at', {
    time: observed ?? t('account-evidence.unknown-time'),
  });
  const source = status?.source?.startsWith('paid-tier')
    ? 'source-paid'
    : status?.source?.startsWith('current-tier')
      ? 'source-current'
      : status?.source === 'allowed-free-tier'
        ? 'source-free'
        : 'source-unknown';
  const models = tierKey === 'pro' ? flagshipNames(account) : '';
  const flagship = models ? t('account-evidence.flagship-models', { models }) : '';
  const description = [tierLabel, message, observedMessage, flagship].filter(Boolean).join('. ');
  const needsAttention =
    status?.refresh_status === 'failed' ||
    status?.observation_status === 'unrecognized' ||
    status?.observation_status === 'missing';

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge
            tabIndex={0}
            role="note"
            aria-label={description}
            variant="outline"
            className={cn(
              'h-5 max-w-28 shrink-0 border px-1.5 text-[10px] font-semibold',
              DEFAULT_TIER_BADGE_CLASS,
              tierKey === ACCOUNT_TIER_UNKNOWN_KEY && 'text-muted-foreground',
              needsAttention && 'border-amber-500/40',
              className,
            )}
            title={description}
          >
            {needsAttention ? (
              <CircleAlert aria-hidden="true" className="mr-1 h-3 w-3 shrink-0 text-amber-600" />
            ) : null}
            {flagship ? <Sparkles aria-hidden="true" className="mr-1 size-3 shrink-0" /> : null}
            <span className="truncate">{tierLabel}</span>
          </Badge>
        </TooltipTrigger>
        <TooltipContent className="max-w-72 space-y-1 text-xs">
          <p>{message}</p>
          <p>{observedMessage}</p>
          {flagship ? <p>{flagship}</p> : null}
          <p>{t(`account-evidence.${source}`)}</p>
          {status ? (
            <p>
              {t('account-evidence.checked-at', {
                time:
                  formatObservationTime(status.checked_at) ?? t('account-evidence.unknown-time'),
              })}
            </p>
          ) : null}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
