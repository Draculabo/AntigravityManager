import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

export function AccountRowRecovery({
  failed,
  actions,
}: {
  failed: boolean;
  actions: ReactElement;
}) {
  const { t } = useTranslation();

  return (
    <div
      className={
        failed
          ? 'flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg bg-amber-50 px-1 py-1.5 text-amber-900 @[348px]:min-h-[58px] @[348px]:px-2.5 dark:bg-amber-950/40 dark:text-amber-200'
          : 'flex'
      }
    >
      {failed ? (
        <div
          className="flex min-w-0 flex-col gap-0.5 px-1"
          role="status"
          title={t('account-evidence.subscription-failed')}
        >
          <span className="text-[13px] leading-[18px] font-semibold break-words text-amber-900 dark:text-amber-200">
            {t('cloud.card.recovery-title')}
          </span>
          <span className="text-xs leading-[16px] break-words text-amber-800/80 dark:text-amber-300/80">
            {t('cloud.card.recovery-note')}
          </span>
        </div>
      ) : null}

      <div className="inline-flex max-w-full flex-wrap items-stretch rounded-md border border-amber-300/70 bg-white shadow-xs dark:border-amber-700/60 dark:bg-amber-950/75 [&>button]:h-7 [&>button]:rounded-sm [&>button]:border-0 [&>button]:bg-transparent [&>button]:px-1.5 [&>button]:shadow-none [&>button]:hover:bg-amber-50/90 [&>button]:focus-visible:ring-inset dark:[&>button]:hover:bg-amber-900/40 [&>button+button]:border-l [&>button+button]:border-solid [&>button+button]:border-amber-200/90 dark:[&>button+button]:border-amber-700/60">
        {actions}
      </div>
    </div>
  );
}
