import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Brain,
  Check,
  Clock,
  Coins,
  Copy,
  Terminal,
  User,
  Zap,
  ChevronDown,
  ChevronRight,
  AlertCircle,
} from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import type { PlaygroundExecuteResult } from '../playground.schema';
import { buildPlaygroundCurl } from '../playground-request';

interface PlaygroundResponseCardProps {
  result: PlaygroundExecuteResult;
  sideLabel?: string;
  selectedAccountEmail?: string;
  accountAvatarUrl?: string;
  baseUrl: string;
  apiKey?: string;
}

function Metric({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="text-muted-foreground truncate text-[11px] font-medium">{label}</dt>
      <dd className="text-foreground mt-0.5 text-xs font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

export const PlaygroundResponseCard: React.FC<PlaygroundResponseCardProps> = ({
  result,
  sideLabel,
  selectedAccountEmail,
  accountAvatarUrl,
  baseUrl,
}) => {
  const { t } = useTranslation();
  const [copiedResponse, setCopiedResponse] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [showThinking, setShowThinking] = useState(false);

  const displayAccount =
    result.attributedAccountEmail ||
    selectedAccountEmail ||
    result.attributedAccountId ||
    t('playground.auto-pool');

  const notMeasured = t('playground.not-measured');
  const metricSeconds = (milliseconds?: number) =>
    milliseconds === undefined ? notMeasured : `${(milliseconds / 1000).toFixed(2)} s`;
  const metricMilliseconds = (milliseconds?: number) =>
    milliseconds === undefined ? notMeasured : `${Math.round(milliseconds)} ms`;
  const metricSpeed = (tokensPerSecond?: number) =>
    tokensPerSecond === undefined ? notMeasured : `${tokensPerSecond.toFixed(1)} tok/s`;

  const onCopyResponse = async () => {
    if (!result.content) {
      return;
    }
    await navigator.clipboard.writeText(result.content);
    setCopiedResponse(true);
    setTimeout(() => setCopiedResponse(false), 2000);
  };

  const onCopyCurl = async () => {
    if (!result.request) {
      return;
    }
    const curlCommand = buildPlaygroundCurl(result.request, baseUrl, result.attributedAccountId);
    await navigator.clipboard.writeText(curlCommand);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 2000);
  };

  return (
    <Card className="border-border flex min-w-0 flex-col rounded-lg border shadow-none">
      <CardHeader className="border-border space-y-2 border-b px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {sideLabel && (
              <span className="text-foreground text-xs font-semibold">{sideLabel}</span>
            )}
            <div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs font-medium">
              {accountAvatarUrl ? (
                <img
                  src={accountAvatarUrl}
                  alt={displayAccount}
                  className="h-4 w-4 shrink-0 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <User size={13} className="text-muted-foreground shrink-0" aria-hidden="true" />
              )}
              <span className="text-foreground max-w-[180px] truncate" title={displayAccount}>
                {displayAccount}
              </span>
            </div>

            <span className="bg-muted text-muted-foreground max-w-[180px] truncate rounded-md px-2 py-0.5 text-xs font-medium">
              {result.model}
            </span>
          </div>

          <span
            className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums ${
              result.success
                ? 'bg-success-soft text-success border-success-border'
                : 'bg-destructive/10 text-destructive border-destructive/20'
            }`}
          >
            {result.success ? '200 OK' : t('playground.http-error', { status: result.status })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <div
            className="text-muted-foreground flex items-center gap-1"
            title={t('playground.latency')}
          >
            <Clock size={12} aria-hidden="true" />
            <span className="tabular-nums">{result.durationMs} ms</span>
          </div>

          {result.totalTokens !== undefined && result.totalTokens > 0 && (
            <div
              className="text-muted-foreground flex items-center gap-1"
              title={t('playground.tokens-total')}
            >
              <Coins size={12} aria-hidden="true" />
              <span className="tabular-nums">{result.totalTokens} tok</span>
            </div>
          )}

          {result.success && (
            <div
              className="text-success flex items-center gap-1 font-semibold"
              title={t('playground.gen-speed')}
            >
              <Zap size={12} aria-hidden="true" />
              <span className="tabular-nums">{metricSpeed(result.generationTokensPerSec)}</span>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-3 p-4">
        {result.success && (
          <dl className="bg-muted/30 border-border grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border px-3.5 py-2.5 sm:grid-cols-3">
            <Metric
              label={t('playground.e2e-duration')}
              value={metricSeconds(result.durationMs)}
              title={t('playground.latency')}
            />
            <Metric
              label={t('playground.response-started')}
              value={metricMilliseconds(result.responseStartedMs)}
            />
            <Metric
              label={t('playground.first-byte')}
              value={metricMilliseconds(result.upstreamFirstByteMs)}
              title={t('playground.tooltip-first-byte')}
            />
            <Metric
              label={t('playground.first-text')}
              value={metricMilliseconds(result.firstTextDeltaMs)}
              title={t('playground.tooltip-first-text')}
            />
            <Metric
              label={t('playground.gen-speed')}
              value={metricSpeed(result.generationTokensPerSec)}
              title={t('playground.tooltip-gen-speed')}
            />
            <Metric
              label={t('playground.e2e-speed')}
              value={metricSpeed(result.e2eTokensPerSec)}
              title={t('playground.tooltip-e2e-speed')}
            />
          </dl>
        )}

        {result.error && (
          <div className="bg-destructive/10 border-destructive/20 text-destructive flex items-start gap-2.5 rounded-lg border p-3 text-sm">
            <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1 overflow-x-auto break-words whitespace-pre-wrap">
              {result.error}
            </div>
          </div>
        )}

        {result.thinkingContent && (
          <div className="bg-warning-soft/50 border-warning-border overflow-hidden rounded-lg border text-xs">
            <button
              type="button"
              aria-expanded={showThinking}
              onClick={() => setShowThinking(!showThinking)}
              className="hover:bg-warning-soft/80 focus-visible:ring-ring flex w-full items-center justify-between gap-2 px-3 py-2 text-left font-medium select-none focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
            >
              <div className="text-warning flex min-w-0 flex-wrap items-center gap-1.5">
                <Brain size={13} aria-hidden="true" />
                <span>{t('playground.thinking-process')}</span>
                {result.firstReasoningDeltaMs !== undefined && (
                  <span className="text-muted-foreground text-[11px] font-normal tabular-nums">
                    {t('playground.first-reasoning')}:{' '}
                    {metricMilliseconds(result.firstReasoningDeltaMs)}
                  </span>
                )}
              </div>
              {showThinking ? (
                <ChevronDown
                  size={14}
                  className="text-muted-foreground shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <ChevronRight
                  size={14}
                  className="text-muted-foreground shrink-0"
                  aria-hidden="true"
                />
              )}
            </button>
            {showThinking && (
              <div className="border-warning-border/60 bg-card/60 text-muted-foreground border-t px-3 py-2.5 font-mono leading-relaxed break-words whitespace-pre-wrap">
                {result.thinkingContent}
              </div>
            )}
          </div>
        )}

        {result.content && (
          <div className="text-foreground flex-1 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {result.content}
          </div>
        )}

        <div className="border-border flex flex-wrap items-center gap-2 border-t pt-3">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={onCopyResponse}
            disabled={!result.content}
            className="gap-1.5"
          >
            {copiedResponse ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
            {copiedResponse ? t('proxy.copied') : t('playground.copy-response')}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onCopyCurl}
            disabled={!result.request}
            className="text-muted-foreground hover:text-foreground gap-1.5"
          >
            {copiedCurl ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Terminal size={13} aria-hidden="true" />
            )}
            {copiedCurl ? t('proxy.copied') : t('playground.copy-curl')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
