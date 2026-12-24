import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  StopCircle,
  Timer,
  User,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { ipc } from '@/ipc/manager';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import type { PlaygroundExecuteResult, PlaygroundReasoningEffort } from '../playground.schema';
import { PlaygroundResponseCard } from './PlaygroundResponseCard';
import { PLAYGROUND_PRESETS, type PromptPreset } from '../types';
import { buildProxyModelOptions } from '../../components/proxy-example-models';
import { PlaygroundModelPicker } from './PlaygroundModelPicker';

interface PlaygroundDualViewProps {
  accounts: CloudAccountView[];
  availableModels?: Array<{ id: string; name: string }>;
  baseUrl: string;
  apiKey?: string;
}

export const PlaygroundDualView: React.FC<PlaygroundDualViewProps> = ({
  accounts,
  availableModels = buildProxyModelOptions(accounts),
  baseUrl,
  apiKey,
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();

  // Shared Prompt & Parameters
  const [prompt, setPrompt] = useState<string>(() => t('playground.dual-default-prompt'));
  const [systemPrompt, setSystemPrompt] = useState<string>('');
  const [temperature, setTemperature] = useState<number>(0.7);
  const [maxTokens, setMaxTokens] = useState<number>(2048);
  const [reasoningEffort, setReasoningEffort] = useState<PlaygroundReasoningEffort>('default');
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const advancedPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showSettings) {
      return;
    }
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    advancedPanelRef.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, [showSettings]);

  // Model A Configuration
  const [accountAId, setAccountAId] = useState<string>('auto');
  const [modelAId, setModelAId] = useState(availableModels[0]?.id ?? '');

  // Model B Configuration
  const [accountBId, setAccountBId] = useState<string>('auto');
  const [modelBId, setModelBId] = useState(availableModels[1]?.id ?? '');
  const effectiveModelAId = availableModels.some((model) => model.id === modelAId)
    ? modelAId
    : (availableModels[0]?.id ?? '');
  const effectiveModelBId = availableModels.some((model) => model.id === modelBId)
    ? modelBId
    : (availableModels[1]?.id ?? availableModels[0]?.id ?? '');

  // Results & Execution state
  const [resultA, setResultA] = useState<PlaygroundExecuteResult | null>(null);
  const [resultB, setResultB] = useState<PlaygroundExecuteResult | null>(null);
  const [isLoadingA, setIsLoadingA] = useState<boolean>(false);
  const [isLoadingB, setIsLoadingB] = useState<boolean>(false);
  const activeRun = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      activeRun.current?.abort();
      activeRun.current = null;
    },
    [],
  );

  const isRunning = isLoadingA || isLoadingB;

  const handleStop = () => {
    activeRun.current?.abort();
    activeRun.current = null;
    setIsLoadingA(false);
    setIsLoadingB(false);
    toast({ title: t('playground.dual-stopped') });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!isRunning && prompt.trim()) {
        handleRun();
      }
    }
  };

  const applyPreset = (preset: PromptPreset) => {
    setPrompt(t(preset.promptKey));
    if (preset.systemPrompt !== undefined) {
      setSystemPrompt(preset.systemPrompt);
    }
  };

  const handleRun = async () => {
    if (!prompt.trim() || !effectiveModelAId || !effectiveModelBId) {
      return;
    }

    activeRun.current?.abort();
    const run = new AbortController();
    activeRun.current = run;
    setIsLoadingA(true);
    setIsLoadingB(true);
    setResultA(null);
    setResultB(null);

    const taskA = ipc.client.gateway.playground
      .execute(
        {
          accountId: accountAId === 'auto' ? undefined : accountAId,
          model: effectiveModelAId,
          prompt,
          systemPrompt: systemPrompt.trim() || undefined,
          temperature,
          maxTokens,
          reasoningEffort: reasoningEffort === 'default' ? undefined : reasoningEffort,
        },
        { signal: run.signal },
      )
      .then((res) => {
        if (activeRun.current === run && !run.signal.aborted) {
          setResultA(res);
        }
      })
      .catch((err) => {
        if (activeRun.current === run && !run.signal.aborted) {
          setResultA({
            success: false,
            content: '',
            model: effectiveModelAId,
            durationMs: 0,
            status: 500,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })
      .finally(() => {
        if (activeRun.current === run && !run.signal.aborted) {
          setIsLoadingA(false);
        }
      });

    const taskB = ipc.client.gateway.playground
      .execute(
        {
          accountId: accountBId === 'auto' ? undefined : accountBId,
          model: effectiveModelBId,
          prompt,
          systemPrompt: systemPrompt.trim() || undefined,
          temperature,
          maxTokens,
          reasoningEffort: reasoningEffort === 'default' ? undefined : reasoningEffort,
        },
        { signal: run.signal },
      )
      .then((res) => {
        if (activeRun.current === run && !run.signal.aborted) {
          setResultB(res);
        }
      })
      .catch((err) => {
        if (activeRun.current === run && !run.signal.aborted) {
          setResultB({
            success: false,
            content: '',
            model: effectiveModelBId,
            durationMs: 0,
            status: 500,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })
      .finally(() => {
        if (activeRun.current === run && !run.signal.aborted) {
          setIsLoadingB(false);
        }
      });

    try {
      await Promise.all([taskA, taskB]);
    } catch {
      toast({
        title: t('playground.request-error'),
        variant: 'destructive',
      });
    } finally {
      if (activeRun.current === run) {
        activeRun.current = null;
      }
    }
  };

  // Matched accounts for display
  const accountA = accounts.find((a) => a.id === accountAId);
  const accountB = accounts.find((a) => a.id === accountBId);

  const quotaA =
    accountA?.quota?.models?.[effectiveModelAId]?.percentage ??
    accountA?.quota?.models?.[`${effectiveModelAId}-high`]?.percentage ??
    accountA?.quota?.models?.[`models/${effectiveModelAId}`]?.percentage;
  const quotaB =
    accountB?.quota?.models?.[effectiveModelBId]?.percentage ??
    accountB?.quota?.models?.[`${effectiveModelBId}-high`]?.percentage ??
    accountB?.quota?.models?.[`models/${effectiveModelBId}`]?.percentage;

  // Comparison metrics between A and B
  const comparisonSummary = useMemo(() => {
    if (!resultA?.success || !resultB?.success) {
      return null;
    }

    const speedA = resultA.generationTokensPerSec;
    const speedB = resultB.generationTokensPerSec;

    let speedDiffText: string | null = null;
    if (typeof speedA === 'number' && typeof speedB === 'number') {
      const diff = Math.round(Math.abs(speedA - speedB) * 10) / 10;
      if (diff > 0.5) {
        const winner = speedA > speedB ? t('playground.model-a') : t('playground.model-b');
        speedDiffText = t('playground.dual-speed-diff', { winner, diff });
      }
    }

    let ttftDiffText: string | null = null;
    if (
      typeof resultA.firstTextDeltaMs === 'number' &&
      typeof resultB.firstTextDeltaMs === 'number'
    ) {
      const diffSec =
        Math.round((Math.abs(resultA.firstTextDeltaMs - resultB.firstTextDeltaMs) / 1000) * 10) /
        10;
      if (diffSec >= 0.1) {
        const winner =
          resultA.firstTextDeltaMs < resultB.firstTextDeltaMs
            ? t('playground.model-a')
            : t('playground.model-b');
        ttftDiffText = t('playground.dual-ttft-diff', { winner, diff: diffSec.toFixed(1) });
      }
    }

    return { speedDiffText, ttftDiffText };
  }, [resultA, resultB, t]);

  return (
    <div className="space-y-5">
      <section className="bg-card border-border space-y-4 rounded-lg border p-5">
        <p className="text-muted-foreground text-xs">{t('playground.dual-desc')}</p>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="bg-muted/25 border-border space-y-2.5 rounded-lg border p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="bg-info-soft text-info border-info-border inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold">
                {t('playground.model-a')}
              </span>
              {quotaA !== undefined && (
                <span className="text-muted-foreground text-[11px] tabular-nums">
                  {t('playground.quota-left')}: {quotaA}%
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="account-a" className="text-[11px]">
                  {t('playground.target-account')}
                </Label>
                <Select value={accountAId} onValueChange={setAccountAId} disabled={isRunning}>
                  <SelectTrigger id="account-a" className="bg-background h-8 text-xs">
                    <SelectValue placeholder={t('playground.auto-pool')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">
                      <div className="flex items-center gap-2">
                        <Sparkles size={12} className="text-primary shrink-0" />
                        <span>{t('playground.auto-pool')}</span>
                      </div>
                    </SelectItem>
                    {accounts.map((acc) => (
                      <SelectItem key={acc.id} value={acc.id}>
                        <div className="flex items-center gap-2">
                          {acc.avatar_url ? (
                            <img
                              src={acc.avatar_url}
                              alt=""
                              className="h-3.5 w-3.5 shrink-0 rounded-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <User size={12} className="text-muted-foreground shrink-0" />
                          )}
                          <span className="font-medium">{acc.name || acc.email}</span>
                          {acc.email && (
                            <span className="text-muted-foreground text-[10px]">({acc.email})</span>
                          )}
                          {acc.status_reason === 'rate_limited' && (
                            <Badge variant="destructive" className="h-4 px-1 text-[9px]">
                              {t('playground.rate-limited')}
                            </Badge>
                          )}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="model-a" className="text-[11px]">
                  {t('playground.model')}
                </Label>
                <PlaygroundModelPicker
                  id="model-a"
                  value={effectiveModelAId}
                  onValueChange={setModelAId}
                  models={availableModels}
                  placeholder={t('playground.select-model')}
                  disabled={isRunning}
                  triggerClassName="bg-background h-8 text-xs"
                  iconSize={12}
                />
              </div>
            </div>
          </div>

          <div className="bg-muted/25 border-border space-y-2.5 rounded-lg border p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="bg-success-soft text-success border-success-border inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold">
                {t('playground.model-b')}
              </span>
              {quotaB !== undefined && (
                <span className="text-muted-foreground text-[11px] tabular-nums">
                  {t('playground.quota-left')}: {quotaB}%
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="account-b" className="text-[11px]">
                  {t('playground.target-account')}
                </Label>
                <Select value={accountBId} onValueChange={setAccountBId} disabled={isRunning}>
                  <SelectTrigger id="account-b" className="bg-background h-8 text-xs">
                    <SelectValue placeholder={t('playground.auto-pool')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">
                      <div className="flex items-center gap-2">
                        <Sparkles size={12} className="text-primary shrink-0" />
                        <span>{t('playground.auto-pool')}</span>
                      </div>
                    </SelectItem>
                    {accounts.map((acc) => (
                      <SelectItem key={acc.id} value={acc.id}>
                        <div className="flex items-center gap-2">
                          {acc.avatar_url ? (
                            <img
                              src={acc.avatar_url}
                              alt=""
                              className="h-3.5 w-3.5 shrink-0 rounded-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <User size={12} className="text-muted-foreground shrink-0" />
                          )}
                          <span className="font-medium">{acc.name || acc.email}</span>
                          {acc.email && (
                            <span className="text-muted-foreground text-[10px]">({acc.email})</span>
                          )}
                          {acc.status_reason === 'rate_limited' && (
                            <Badge variant="destructive" className="h-4 px-1 text-[9px]">
                              {t('playground.rate-limited')}
                            </Badge>
                          )}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="model-b" className="text-[11px]">
                  {t('playground.model')}
                </Label>
                <PlaygroundModelPicker
                  id="model-b"
                  value={effectiveModelBId}
                  onValueChange={setModelBId}
                  models={availableModels}
                  placeholder={t('playground.select-model')}
                  disabled={isRunning}
                  triggerClassName="bg-background h-8 text-xs"
                  iconSize={12}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="dual-prompt" className="text-xs font-medium">
              {t('playground.prompt')}
            </Label>
            <div className="flex flex-wrap items-center gap-1.5">
              {PLAYGROUND_PRESETS.map((p) => (
                <Button
                  key={p.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => applyPreset(p)}
                  disabled={isRunning}
                  className="text-muted-foreground hover:text-foreground h-7 rounded-md px-2.5 text-xs"
                >
                  {t(p.titleKey)}
                </Button>
              ))}
              <span className="text-muted-foreground ms-1 text-[11px]">
                {t('playground.ctrl-enter-hint')}
              </span>
            </div>
          </div>
          <textarea
            id="dual-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={isRunning}
            rows={3}
            placeholder={t('playground.prompt-placeholder')}
            className="border-input/70 bg-background placeholder:text-muted-foreground focus-visible:ring-ring flex min-h-[88px] w-full resize-y rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed focus-visible:ring-2 focus-visible:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={showSettings}
              aria-controls="dual-advanced-settings"
              onClick={() => setShowSettings(!showSettings)}
              className="text-muted-foreground hover:text-foreground h-8 gap-1.5 px-2.5 text-xs"
            >
              <Sliders size={13} aria-hidden="true" />
              <span>{t('playground.advanced-settings')}</span>
              {showSettings ? (
                <ChevronUp size={13} aria-hidden="true" />
              ) : (
                <ChevronDown size={13} aria-hidden="true" />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setPrompt('')}
              disabled={isRunning || !prompt}
              className="text-muted-foreground hover:text-foreground h-8 gap-1 px-2.5 text-xs"
            >
              <RotateCcw size={13} aria-hidden="true" />
              {t('playground.clear')}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            {isRunning && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleStop}
                className="h-9 gap-1.5 px-3.5 text-xs font-medium"
              >
                <StopCircle size={14} aria-hidden="true" />
                <span>{t('playground.stop')}</span>
              </Button>
            )}

            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={handleRun}
              disabled={isRunning || !prompt.trim() || !effectiveModelAId || !effectiveModelBId}
              className="h-9 gap-1.5 px-4 text-xs font-medium"
            >
              {isRunning ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <Play size={14} aria-hidden="true" />
              )}
              {isRunning ? t('playground.running-dual') : t('playground.run-dual')}
            </Button>
          </div>
        </div>

        {showSettings && (
          <div
            ref={advancedPanelRef}
            id="dual-advanced-settings"
            className="bg-muted/30 border-border max-h-[min(55vh,360px)] space-y-2.5 overflow-y-auto rounded-lg border p-3 text-xs"
          >
            <div className="space-y-1">
              <Label htmlFor="dual-system-prompt" className="text-xs">
                {t('playground.system-prompt')}
              </Label>
              <textarea
                id="dual-system-prompt"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                disabled={isRunning}
                placeholder={t('playground.system-prompt-placeholder')}
                rows={2}
                className="border-input/70 bg-background placeholder:text-muted-foreground focus-visible:ring-ring flex w-full resize-y rounded-md border px-3 py-1.5 text-xs focus-visible:ring-2 focus-visible:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="dual-temperature" className="text-xs">
                  {t('playground.temperature')} ({temperature})
                </Label>
                <Input
                  id="dual-temperature"
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={temperature}
                  onChange={(e) => setTemperature(Number.parseFloat(e.target.value) || 0.7)}
                  disabled={isRunning}
                  className="bg-background h-8 text-xs tabular-nums"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="dual-max-tokens" className="text-xs">
                  {t('playground.max-tokens')}
                </Label>
                <Input
                  id="dual-max-tokens"
                  type="number"
                  step="256"
                  min="64"
                  max="65536"
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(Number.parseInt(e.target.value, 10) || 2048)}
                  disabled={isRunning}
                  className="bg-background h-8 text-xs tabular-nums"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="dual-reasoning" className="text-xs">
                  {t('playground.reasoning-level')}
                </Label>
                <Select
                  value={reasoningEffort}
                  onValueChange={(val) => setReasoningEffort(val as PlaygroundReasoningEffort)}
                  disabled={isRunning}
                >
                  <SelectTrigger id="dual-reasoning" className="bg-background h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">{t('playground.reasoning-default')}</SelectItem>
                    <SelectItem value="off">{t('playground.reasoning-off')}</SelectItem>
                    <SelectItem value="low">{t('playground.reasoning-low')}</SelectItem>
                    <SelectItem value="medium">{t('playground.reasoning-medium')}</SelectItem>
                    <SelectItem value="high">{t('playground.reasoning-high')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Comparison Highlights Banner */}
      {comparisonSummary && (comparisonSummary.speedDiffText || comparisonSummary.ttftDiffText) && (
        <div className="bg-info-soft border-info-border flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border px-4 py-2.5 text-xs">
          <div className="text-info flex items-center gap-1.5 font-semibold">
            <Sparkles size={14} aria-hidden="true" />
            <span>{t('playground.comparison-summary')}</span>
          </div>
          {comparisonSummary.speedDiffText && (
            <div className="text-success flex items-center gap-1 font-medium tabular-nums">
              <Zap size={13} aria-hidden="true" />
              <span>{comparisonSummary.speedDiffText}</span>
            </div>
          )}
          {comparisonSummary.ttftDiffText && (
            <div className="text-info flex items-center gap-1 font-medium tabular-nums">
              <Timer size={13} aria-hidden="true" />
              <span>{comparisonSummary.ttftDiffText}</span>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="min-w-0">
          {isLoadingA && (
            <div className="bg-card border-border text-muted-foreground flex flex-col items-center justify-center gap-2 rounded-lg border p-8 text-center">
              <Loader2 size={22} className="text-primary animate-spin" aria-hidden="true" />
              <div className="text-xs font-medium">{t('playground.running')}</div>
            </div>
          )}

          {!isLoadingA && resultA && (
            <PlaygroundResponseCard
              result={resultA}
              sideLabel={t('playground.model-a')}
              selectedAccountEmail={accountA?.email}
              accountAvatarUrl={accountA?.avatar_url ?? undefined}
              baseUrl={baseUrl}
              apiKey={apiKey}
            />
          )}

          {!isLoadingA && !resultA && (
            <div className="border-border text-muted-foreground rounded-lg border border-dashed p-8 text-center text-xs">
              {t('playground.dual-awaiting')}
            </div>
          )}
        </div>

        <div className="min-w-0">
          {isLoadingB && (
            <div className="bg-card border-border text-muted-foreground flex flex-col items-center justify-center gap-2 rounded-lg border p-8 text-center">
              <Loader2 size={22} className="text-primary animate-spin" aria-hidden="true" />
              <div className="text-xs font-medium">{t('playground.running')}</div>
            </div>
          )}

          {!isLoadingB && resultB && (
            <PlaygroundResponseCard
              result={resultB}
              sideLabel={t('playground.model-b')}
              selectedAccountEmail={accountB?.email}
              accountAvatarUrl={accountB?.avatar_url ?? undefined}
              baseUrl={baseUrl}
              apiKey={apiKey}
            />
          )}

          {!isLoadingB && !resultB && (
            <div className="border-border text-muted-foreground rounded-lg border border-dashed p-8 text-center text-xs">
              {t('playground.dual-awaiting')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
