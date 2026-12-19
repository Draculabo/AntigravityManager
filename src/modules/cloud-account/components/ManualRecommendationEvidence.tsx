import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/shared/ui/utils';
import type { ManualAccountRecommendationEvidence } from '@/modules/cloud-account/utils/manual-account-recommendation';
import type { CloudSwitchTarget } from '@/shared/platform/antigravityAppTarget';
import { formatObservationTime } from '../utils/quota-evidence';

interface ManualRecommendationEvidenceProps {
  recommendation: ManualAccountRecommendationEvidence;
  className?: string;
}

const CLIENT_LABELS: Record<CloudSwitchTarget, string> = {
  classic: 'cloud.card.client-app',
  ide: 'cloud.card.client-ide',
  agy: 'cloud.card.client-cli',
  acp: 'cloud.card.client-acp',
};

export function ManualRecommendationEvidence({
  recommendation,
  className,
}: ManualRecommendationEvidenceProps) {
  const { t, i18n } = useTranslation();
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent' });
  if (recommendation.kind === 'weekly-cutoff') {
    const observed = formatObservationTime(recommendation.observedAt);
    return (
      <div className="text-muted-foreground min-w-0 basis-full text-xs">
        <p>
          {t('cloud.recommendation.weekly-cutoff', {
            family: recommendation.family === 'gemini' ? 'Gemini' : 'Claude',
            remaining: percent.format(recommendation.percentage / 100),
            threshold: percent.format(recommendation.threshold / 100),
          })}
        </p>
        <p>
          {t('account-evidence.observed-at', {
            time: observed ?? t('account-evidence.unknown-time'),
          })}
        </p>
      </div>
    );
  }

  const quotaLabel =
    recommendation.balance.source === 'model'
      ? t(`cloud.recommendation.${recommendation.family}-model-balance`)
      : recommendation.family === 'gemini'
        ? t('cloud.quota-display.five-hours-gemini')
        : t('cloud.quota-display.five-hours-claude');
  const clients = recommendation.targets.map((target) => t(CLIENT_LABELS[target])).join(', ');

  return (
    <Badge
      variant="secondary"
      className={cn(
        'border-primary/20 bg-primary/10 text-primary max-w-full gap-1 px-1.5 py-0.5 text-xs font-semibold',
        className,
      )}
    >
      <Sparkles aria-hidden="true" className="h-3 w-3 shrink-0" />
      <span className="min-w-0 wrap-break-word">
        {t('cloud.recommendation.badge')} · {quotaLabel}{' '}
        {percent.format(recommendation.balance.percentage / 100)} · {clients}
      </span>
    </Badge>
  );
}
