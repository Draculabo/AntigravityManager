import { useTranslation } from 'react-i18next';

export function LocalTrafficBadge() {
  const { t } = useTranslation();
  return (
    <span className="shrink-0 rounded border border-violet-300 px-1.5 text-xs leading-4 font-medium whitespace-nowrap text-violet-700 dark:border-violet-500/60 dark:text-violet-200">
      {t('traffic.local-traffic-badge')}
    </span>
  );
}
