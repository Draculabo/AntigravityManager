import { useTranslation } from 'react-i18next';
import type { CloudQuotaBucket } from '../types';
import { formatObservationTime, quotaBucketReason } from '../utils/quota-evidence';
import { weeklyQuotaObservation } from '../utils/weekly-quota-cycle';

const percentFormat: Intl.NumberFormatOptions = {
  style: 'percent',
  maximumFractionDigits: 1,
};

/** Shared by detailed rows and compact tooltips; it never treats display rounding as exhaustion. */
export function QuotaBucketEvidence({ bucket, now }: { bucket: CloudQuotaBucket; now: number }) {
  const { t, i18n } = useTranslation();
  const observed = formatObservationTime(bucket.observed_at);
  const reason = quotaBucketReason(bucket, now);
  const weeklyObservation = weeklyQuotaObservation(bucket, now);
  return (
    <div className="text-muted-foreground mt-1 space-y-0.5 text-[10px]">
      <p>
        {t('account-evidence.observed-at', {
          time: observed ?? t('account-evidence.unknown-time'),
        })}
      </p>
      {weeklyObservation && (
        <p>
          {t('cloud.quota-window.weekly-cycle-comparison', {
            quota: weeklyObservation.quotaRemaining.toLocaleString(i18n.language, percentFormat),
            time: weeklyObservation.cycleRemaining.toLocaleString(i18n.language, percentFormat),
          })}
        </p>
      )}
      {reason ? (
        <p className="text-amber-700 dark:text-amber-400">{t(`account-evidence.${reason}`)}</p>
      ) : null}
    </div>
  );
}
