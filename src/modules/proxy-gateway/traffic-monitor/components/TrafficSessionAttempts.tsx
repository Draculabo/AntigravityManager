import { useTranslation } from 'react-i18next';
import { getDeclaredContextWindow } from '../../antigravity/ModelSpecs';
import type { UsageSessionAttempt } from '../../audit/usage-overview.schema';
import { OutcomeBadge } from '../AuditOutcomeBadge';
import { formatTrafficTime } from '../format-traffic-time';
import { LocalTrafficBadge } from './LocalTrafficBadge';

export function TrafficSessionAttempts({
  rows,
  truncated,
  openAttempt,
}: {
  rows: readonly UsageSessionAttempt[];
  truncated: boolean;
  openAttempt: (attempt: UsageSessionAttempt) => void;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const change = new Intl.NumberFormat(i18n.language, { signDisplay: 'exceptZero' });
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 1,
  });

  return (
    <details className="rounded-lg border">
      <summary className="focus-visible:ring-ring cursor-pointer rounded-lg px-3 py-2 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none">
        {t('traffic.usage-session-input-by-call')}
      </summary>
      <div className="space-y-2 border-t p-3">
        <p className="text-muted-foreground text-xs">{t('traffic.usage-session-input-help')}</p>
        {truncated && (
          <p className="text-muted-foreground text-xs">
            {t('traffic.usage-session-input-recent', { count: rows.length })}
          </p>
        )}
        {!rows.length ? (
          <p className="text-muted-foreground text-xs">{t('traffic.usage-session-input-empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table
              aria-label={t('traffic.usage-session-input-by-call')}
              className="w-full text-start text-xs tabular-nums"
            >
              <thead className="text-muted-foreground border-b">
                <tr>
                  <th scope="col" className="px-2 py-2 text-start">
                    {t('traffic.time')}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start">
                    {t('traffic.physical-model')}
                  </th>
                  <th scope="col" className="px-2 py-2 text-end">
                    {t('traffic.input-tokens')}
                  </th>
                  <th scope="col" className="px-2 py-2 text-end">
                    {t('traffic.usage-session-input-change')}
                  </th>
                  <th scope="col" className="px-2 py-2 text-end">
                    {t('traffic.usage-session-input-cache')}
                  </th>
                  <th scope="col" className="px-2 py-2 text-end">
                    {t('traffic.usage-session-input-window')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((attempt, index) => {
                  const previous = rows[index - 1];
                  const window = getDeclaredContextWindow(attempt.model ?? '');
                  const time = formatTrafficTime(attempt.timestamp);
                  const model = attempt.model ?? t('traffic.unknown');
                  const delta =
                    attempt.outcome === 'completed' &&
                    previous?.outcome === 'completed' &&
                    attempt.model !== null &&
                    previous.model === attempt.model &&
                    attempt.inputTokens !== null &&
                    previous.inputTokens !== null
                      ? attempt.inputTokens - previous.inputTokens
                      : null;
                  return (
                    <tr key={attempt.attemptId}>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          aria-label={t('traffic.usage-session-input-open', { model, time })}
                          className="text-primary focus-visible:ring-ring rounded-sm text-start underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
                          onClick={() => openAttempt(attempt)}
                        >
                          {time}
                        </button>
                        <div className="text-muted-foreground">
                          {t('traffic.attempt', { index: attempt.attemptIndex })}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="wrap-anywhere">{model}</span>
                          {attempt.local && <LocalTrafficBadge />}
                          {attempt.outcome !== 'completed' && (
                            <OutcomeBadge outcome={attempt.outcome} />
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2 text-end">
                        {attempt.inputTokens === null ? '—' : number.format(attempt.inputTokens)}
                      </td>
                      <td className="px-2 py-2 text-end">
                        {delta === null ? '—' : change.format(delta)}
                      </td>
                      <td className="px-2 py-2 text-end">
                        {attempt.cachedTokens === null ? '—' : number.format(attempt.cachedTokens)}
                      </td>
                      <td className="px-2 py-2 text-end">
                        {window && attempt.inputTokens !== null
                          ? percent.format(attempt.inputTokens / window)
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}
