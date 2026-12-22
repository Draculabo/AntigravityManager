import { useTranslation } from 'react-i18next';

interface AccountQuotaRefreshNoticeProps {
  refreshStatus?: 'succeeded' | 'failed';
}

export function AccountQuotaRefreshNotice({ refreshStatus }: AccountQuotaRefreshNoticeProps) {
  const { t } = useTranslation();
  if (refreshStatus !== 'failed') {
    return null;
  }

  return (
    <p role="status" className="mt-1 text-xs leading-snug text-amber-700 dark:text-amber-300">
      {t('account-evidence.subscription-failed')}
    </p>
  );
}
