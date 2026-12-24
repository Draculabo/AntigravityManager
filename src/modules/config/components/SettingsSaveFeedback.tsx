import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { useAppConfig } from '../hooks/useAppConfig';

type Props = Pick<
  ReturnType<typeof useAppConfig>,
  | 'config'
  | 'retryService'
  | 'saveOutcomes'
  | 'applyIssues'
  | 'restartFields'
  | 'applicationState'
  | 'hasUnsavedChanges'
  | 'isSaving'
  | 'retrySave'
>;

export function SettingsSaveFeedback(props: Props) {
  const { t } = useTranslation();
  const applicationState = props.applicationState;
  const applyIssues = props.applyIssues;
  const restartFields = props.restartFields;
  const initialization = props.config?.initialization;
  const initializationFailed = initialization?.writeback === 'failed';
  const failed = props.saveOutcomes.some((outcome) => outcome.state === 'failed');
  if (
    !initializationFailed &&
    !failed &&
    applicationState !== 'partial-failure' &&
    !restartFields.length
  ) {
    return null;
  }
  const hasError = initializationFailed || failed || applicationState === 'partial-failure';
  return (
    <section
      className={
        hasError
          ? 'border-destructive/30 bg-destructive/10 text-foreground flex items-start gap-3 rounded-lg border p-4 text-sm'
          : 'border-warning-border bg-warning-soft text-foreground flex items-start gap-3 rounded-lg border p-4 text-sm'
      }
      aria-live="polite"
    >
      <AlertTriangle
        className={
          hasError
            ? 'text-destructive mt-0.5 size-4 shrink-0'
            : 'text-warning mt-0.5 size-4 shrink-0'
        }
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 space-y-2">
        {initializationFailed ? (
          <>
            <p role="alert" className="font-medium">
              {t('settings.defaults-writeback-failed')}
            </p>
            {initialization.diagnosticId ? (
              <p className="text-muted-foreground font-mono text-xs break-all">
                {t('proxy.service.persistence-diagnostic', {
                  diagnosticId: initialization.diagnosticId,
                })}
              </p>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                props.retryService();
              }}
            >
              {t('settings.service-retry')}
            </Button>
          </>
        ) : null}
        {failed ? (
          <>
            <p role="alert" className="font-medium">
              {t('settings.partial-save-failed')}
            </p>
            <ul className="space-y-1 text-xs">
              {props.saveOutcomes.map((outcome) => (
                <li key={outcome.owner}>
                  {t('settings.save-owner-' + outcome.owner)}:{' '}
                  {t('settings.save-state-' + outcome.state)}
                </li>
              ))}
            </ul>
            {props.hasUnsavedChanges ? (
              <Button
                variant="outline"
                size="sm"
                disabled={props.isSaving}
                onClick={() => {
                  props.retrySave().catch(() => undefined);
                }}
              >
                {t('settings.retry-unsaved')}
              </Button>
            ) : null}
          </>
        ) : null}
        {applicationState === 'partial-failure' ? (
          <p role="alert" className="font-medium">
            {t('settings.service-apply-failed')}
          </p>
        ) : null}
        {applyIssues.length ? (
          <ul className="space-y-2">
            {applyIssues.map((issue) => (
              <li key={issue.diagnosticId}>
                <p>{t('settings.apply-step-' + issue.step)}</p>
                <p className="text-muted-foreground font-mono text-xs break-all">
                  {t('proxy.service.persistence-diagnostic', { diagnosticId: issue.diagnosticId })}
                </p>
                {issue.fields.length ? (
                  <p className="text-muted-foreground text-xs break-all">
                    {t('settings.affected-fields', { fields: issue.fields.join(', ') })}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {restartFields.length ? (
          <p className="text-xs">
            {t('settings.restart-fields', { fields: restartFields.join(', ') })}
          </p>
        ) : null}
      </div>
    </section>
  );
}
