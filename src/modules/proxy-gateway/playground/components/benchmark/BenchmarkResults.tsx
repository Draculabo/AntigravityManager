import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { BenchmarkModelRow, BenchmarkSample } from '../../types';
import { MIN_BENCHMARK_SAMPLES } from '../../benchmark-stats';
import { buildBenchmarkReport } from './benchmark-export';

function successfulSamples(row: BenchmarkModelRow): BenchmarkSample[] {
  return row.samples.filter((sample) => sample.status === 'success');
}

export function BenchmarkResults({
  rows,
  accountName,
}: {
  rows: BenchmarkModelRow[];
  accountName: string;
}) {
  const { t } = useTranslation();
  const [inspected, setInspected] = useState<BenchmarkModelRow | null>(null);
  const [copyError, setCopyError] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearCopiedTimer = () => {
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };
  useEffect(
    () => () => {
      clearCopiedTimer();
    },
    [],
  );
  const notMeasured = t('playground.not-measured');
  const successful = rows.filter((row) => row.status === 'success');
  const failed = rows.filter((row) => row.status === 'error');
  const average = (values: number[]) =>
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
  const seconds = (value?: number) =>
    value === undefined
      ? notMeasured
      : `${(value / 1000).toFixed(1)} ${t('playground.seconds-short')}`;
  const speed = (value?: number) =>
    value === undefined ? notMeasured : `${value.toFixed(1)} tok/s`;
  const fastestGeneration = [...successful]
    .filter((row) => row.medianGenerationTokensPerSec !== undefined)
    .sort(
      (a, b) => (b.medianGenerationTokensPerSec ?? 0) - (a.medianGenerationTokensPerSec ?? 0),
    )[0];
  const fastestFirstText = [...successful]
    .filter((row) => row.medianFirstTextMs !== undefined)
    .sort((a, b) => (a.medianFirstTextMs ?? 0) - (b.medianFirstTextMs ?? 0))[0];
  const totalSamples = rows.reduce((sum, row) => sum + row.samples.length, 0);
  const summary = [
    [t('playground.passed-failed'), `${successful.length} / ${failed.length}`],
    [
      t('playground.avg-ttft'),
      seconds(
        average(
          successful.flatMap((row) =>
            row.medianFirstTextMs === undefined ? [] : [row.medianFirstTextMs],
          ),
        ),
      ),
    ],
    [
      t('playground.avg-gen-speed'),
      speed(
        average(
          successful.flatMap((row) =>
            row.medianGenerationTokensPerSec === undefined
              ? []
              : [row.medianGenerationTokensPerSec],
          ),
        ),
      ),
    ],
    [t('playground.samples'), String(totalSamples)],
    [
      t('playground.fastest-gen'),
      fastestGeneration
        ? `${fastestGeneration.modelName}: ${speed(fastestGeneration.medianGenerationTokensPerSec)}`
        : notMeasured,
    ],
    [
      t('playground.fastest-ttft'),
      fastestFirstText
        ? `${fastestFirstText.modelName}: ${seconds(fastestFirstText.medianFirstTextMs)}`
        : notMeasured,
    ],
  ];
  if (!rows.length) {
    return null;
  }

  const lastSample = (row: BenchmarkModelRow): BenchmarkSample | undefined =>
    row.samples[row.samples.length - 1];
  const sampleCount = (row: BenchmarkModelRow) => {
    const succeeded = successfulSamples(row).length;
    return `${succeeded}/${row.samples.length}`;
  };
  const p95 = (
    value: number | undefined,
    count: number,
    format: (measured: number) => string = seconds,
  ): string =>
    value === undefined
      ? count > 0 && count < MIN_BENCHMARK_SAMPLES
        ? t('playground.insufficient-samples', { count: MIN_BENCHMARK_SAMPLES })
        : notMeasured
      : format(value);

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {summary.map(([label, value]) => (
          <div key={label} className="bg-card border-border min-w-0 rounded-lg border px-4 py-3">
            <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
            <dd
              className="text-foreground mt-1 truncate text-base font-semibold tabular-nums"
              title={value}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <section className="bg-card border-border overflow-hidden rounded-lg border">
        <header className="border-border flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="text-foreground min-w-0 truncate text-sm font-semibold">
            {accountName
              ? `${t('playground.benchmark-results-title')} · ${accountName}`
              : t('playground.benchmark-results-title')}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {copyError && (
              <p role="alert" className="text-destructive text-xs">
                {t('playground.request-error')}
              </p>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              disabled={!rows.some((row) => row.samples.length)}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(buildBenchmarkReport(rows, accountName, t));
                  clearCopiedTimer();
                  setCopyError(false);
                  setCopiedReport(true);
                  copiedTimerRef.current = setTimeout(() => {
                    copiedTimerRef.current = null;
                    setCopiedReport(false);
                  }, 2000);
                } catch {
                  clearCopiedTimer();
                  setCopiedReport(false);
                  setCopyError(true);
                }
              }}
            >
              {copiedReport ? (
                <Check size={13} aria-hidden="true" />
              ) : (
                <Copy size={13} aria-hidden="true" />
              )}
              {copiedReport ? t('playground.report-copied') : t('playground.copy-markdown')}
            </Button>
          </div>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-muted/35 text-muted-foreground border-border border-b">
              <tr>
                {[
                  'model',
                  'quota-left',
                  'status',
                  'first-text-median',
                  'first-text-p95',
                  'gen-median',
                  'gen-p95',
                  'tokens-total',
                  'samples',
                  'view',
                ].map((key) => (
                  <th key={key} scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">
                    {t(`playground.${key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const last = lastSample(row);
                const succeeded = successfulSamples(row).length;
                const httpCode = last?.httpStatus ?? 500;
                const isHttpRow = row.status === 'success' || row.status === 'error';
                const statusBadgeClass = isHttpRow
                  ? httpCode >= 200 && httpCode < 300
                    ? 'bg-success-soft text-success border-success-border'
                    : 'bg-destructive/10 text-destructive border-destructive/20'
                  : row.status === 'running'
                    ? 'bg-info-soft text-info border-info-border'
                    : 'bg-muted text-muted-foreground border-border';
                return (
                  <tr
                    key={row.modelId}
                    className="border-border/70 hover:bg-muted/30 border-t transition-colors"
                  >
                    <th scope="row" className="text-foreground px-3 py-2.5 font-medium">
                      {row.modelName}
                    </th>
                    <td className="px-3 py-2.5">
                      {row.quotaPercentage === undefined ? '-' : `${row.quotaPercentage}%`}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${statusBadgeClass}`}
                      >
                        {isHttpRow
                          ? `HTTP ${httpCode}`
                          : t(`playground.${row.status === 'idle' ? 'pending' : row.status}`)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5" title={t('playground.tooltip-first-text')}>
                      {seconds(row.medianFirstTextMs)}
                    </td>
                    <td className="px-3 py-2.5">{p95(row.p95FirstTextMs, succeeded)}</td>
                    <td className="px-3 py-2.5" title={t('playground.tooltip-gen-speed')}>
                      {speed(row.medianGenerationTokensPerSec)}
                    </td>
                    <td className="px-3 py-2.5">
                      {p95(row.p95GenerationTokensPerSec, succeeded, speed)}
                    </td>
                    <td className="px-3 py-2.5">
                      {last?.promptTokens ?? '-'} / {last?.completionTokens ?? '-'}
                    </td>
                    <td className="px-3 py-2.5">{sampleCount(row)}</td>
                    <td className="px-3 py-2.5">
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={!row.samples.length}
                        aria-label={`${t('playground.view-response')}: ${row.modelName}`}
                        onClick={() => setInspected(row)}
                      >
                        <Eye size={14} aria-hidden="true" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <Dialog
        open={!!inspected}
        onOpenChange={(open) => {
          if (!open) {
            setInspected(null);
          }
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{inspected?.modelName}</DialogTitle>
            <DialogDescription className="tabular-nums">
              {t('playground.first-text')}: {seconds(inspected?.medianFirstTextMs)} ·{' '}
              {t('playground.gen-speed')}: {speed(inspected?.medianGenerationTokensPerSec)} ·{' '}
              {t('playground.samples')}: {inspected ? sampleCount(inspected) : '-'}
            </DialogDescription>
          </DialogHeader>
          {inspected?.samples.some((sample) => sample.error) && (
            <p
              role="alert"
              className="bg-destructive/10 border-destructive/20 text-destructive rounded-lg border p-3 text-xs break-words whitespace-pre-wrap"
            >
              {[...(inspected?.samples ?? [])].reverse().find((sample) => sample.error)?.error}
            </p>
          )}
          {inspected?.samples.some((sample) => sample.thinkingContent) && (
            <details className="bg-muted/30 border-border rounded-lg border p-3 text-xs">
              <summary className="text-foreground cursor-default font-medium">
                {t('playground.thinking-process')}
              </summary>
              <p className="text-muted-foreground mt-2 font-mono leading-relaxed break-words whitespace-pre-wrap">
                {
                  [...(inspected?.samples ?? [])].reverse().find((sample) => sample.thinkingContent)
                    ?.thinkingContent
                }
              </p>
            </details>
          )}
          <p className="bg-muted/20 border-border text-foreground rounded-lg border p-3.5 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {[...(inspected?.samples ?? [])].reverse().find((sample) => sample.content)?.content}
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
