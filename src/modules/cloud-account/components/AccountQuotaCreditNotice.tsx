import { useTranslation } from 'react-i18next';
import type { CloudAICredits } from '@/modules/cloud-account/types';

export function AccountQuotaCreditNotice({ credits }: { credits?: CloudAICredits }) {
  const { t } = useTranslation();
  if (credits?.minimumForOverage === undefined || credits.credits >= credits.minimumForOverage) {
    return null;
  }
  return (
    <p className="text-muted-foreground text-xs leading-snug">
      {t('cloud.card.ai-credits-overage-unavailable')}
    </p>
  );
}
