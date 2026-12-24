import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  ChevronUp,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  StopCircle,
  User,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import { PLAYGROUND_PRESETS, type PromptPreset } from '../types';
import { buildProxyModelOptions } from '../../components/proxy-example-models';
import type { PlaygroundReasoningEffort } from '../playground.schema';
import { PlaygroundModelPicker } from './PlaygroundModelPicker';

interface PlaygroundControlsProps {
  accounts: CloudAccountView[];
  selectedAccountId: string;
  onSelectAccount: (id: string) => void;
  selectedModel: string;
  onSelectModel: (model: string) => void;
  prompt: string;
  onChangePrompt: (prompt: string) => void;
  systemPrompt: string;
  onChangeSystemPrompt: (sys: string) => void;
  temperature: number;
  onChangeTemperature: (temp: number) => void;
  maxTokens: number;
  onChangeMaxTokens: (tokens: number) => void;
  reasoningEffort: PlaygroundReasoningEffort;
  onChangeReasoningEffort: (effort: PlaygroundReasoningEffort) => void;
  isLoading: boolean;
  onRun: () => void;
  onStop?: () => void;
  availableModels?: Array<{ id: string; name: string }>;
}

export const PlaygroundControls: React.FC<PlaygroundControlsProps> = ({
  accounts,
  selectedAccountId,
  onSelectAccount,
  selectedModel,
  onSelectModel,
  prompt,
  onChangePrompt,
  systemPrompt,
  onChangeSystemPrompt,
  temperature,
  onChangeTemperature,
  maxTokens,
  onChangeMaxTokens,
  reasoningEffort,
  onChangeReasoningEffort,
  isLoading,
  onRun,
  onStop,
  availableModels = buildProxyModelOptions(accounts),
}) => {
  const { t } = useTranslation();
  const [showSettings, setShowSettings] = useState(false);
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

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!isLoading && prompt.trim()) {
        onRun();
      }
    }
  };

  const applyPreset = (preset: PromptPreset) => {
    onChangePrompt(t(preset.promptKey));
    if (preset.systemPrompt !== undefined) {
      onChangeSystemPrompt(preset.systemPrompt);
    }
  };

  // Find quota % of selected model on selected account (if specific account is picked)
  const activeAccount = accounts.find((acc) => acc.id === selectedAccountId);
  const selectedModelQuota =
    activeAccount?.quota?.models?.[selectedModel]?.percentage ??
    activeAccount?.quota?.models?.[`${selectedModel}-high`]?.percentage ??
    activeAccount?.quota?.models?.[`models/${selectedModel}`]?.percentage;

  return (
    <div className="flex flex-col space-y-4">
      {/* Target Account & Model Selectors */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex min-h-5 items-center justify-between gap-2">
            <Label htmlFor="playground-account" className="text-xs font-medium">
              {t('playground.target-account')}
            </Label>
            {selectedModelQuota !== undefined && (
              <Badge variant="outline" className="text-[11px] font-normal tabular-nums">
                {t('playground.quota-left')}: {selectedModelQuota}%
              </Badge>
            )}
          </div>
          <Select value={selectedAccountId} onValueChange={onSelectAccount}>
            <SelectTrigger id="playground-account" className="h-9 text-xs">
              <SelectValue placeholder={t('playground.auto-pool')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">
                <div className="flex items-center gap-2">
                  <Sparkles size={13} className="text-primary shrink-0" />
                  <span>{t('playground.auto-pool-desc')}</span>
                </div>
              </SelectItem>
              {accounts.map((acc) => (
                <SelectItem key={acc.id} value={acc.id}>
                  <div className="flex items-center gap-2">
                    {acc.avatar_url ? (
                      <img
                        src={acc.avatar_url}
                        alt=""
                        className="h-4 w-4 shrink-0 rounded-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <User size={13} className="text-muted-foreground shrink-0" />
                    )}
                    <span className="font-medium">{acc.name || acc.email}</span>
                    {acc.email && acc.name && (
                      <span className="text-muted-foreground text-[11px]">({acc.email})</span>
                    )}
                    {acc.status_reason === 'rate_limited' && (
                      <Badge variant="destructive" className="h-4 px-1 text-[10px]">
                        {t('playground.rate-limited')}
                      </Badge>
                    )}
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <div className="flex min-h-5 items-center justify-between gap-2">
            <Label htmlFor="playground-model" className="text-xs font-medium">
              {t('playground.model')}
            </Label>
          </div>
          <PlaygroundModelPicker
            id="playground-model"
            value={selectedModel}
            onValueChange={onSelectModel}
            models={availableModels}
            placeholder={t('playground.select-model')}
            triggerClassName="h-9 text-xs"
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="playground-prompt" className="text-xs font-medium">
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
          id="playground-prompt"
          value={prompt}
          onChange={(e) => onChangePrompt(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('playground.prompt-placeholder')}
          rows={3}
          className="border-input/70 bg-background placeholder:text-muted-foreground focus-visible:ring-ring flex min-h-[84px] w-full resize-y rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed focus-visible:ring-2 focus-visible:outline-none"
        />
      </div>

      <div className="border-border/60 space-y-2.5 border-t pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={showSettings}
              aria-controls="playground-advanced-settings"
              onClick={() => setShowSettings(!showSettings)}
              className={`h-8 gap-1.5 px-2.5 text-xs ${showSettings ? 'bg-muted/70 text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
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
              onClick={() => onChangePrompt('')}
              disabled={!prompt}
              className="text-muted-foreground hover:text-foreground h-8 gap-1 px-2.5 text-xs"
            >
              <RotateCcw size={13} aria-hidden="true" />
              {t('playground.clear')}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            {isLoading && onStop && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={onStop}
                className="h-9 gap-1.5 px-3.5 text-xs"
              >
                <StopCircle size={14} aria-hidden="true" />
                {t('playground.stop')}
              </Button>
            )}

            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={onRun}
              disabled={isLoading || availableModels.length === 0 || !prompt.trim()}
              className="h-9 gap-1.5 px-4 text-xs font-medium"
            >
              <Play size={14} className={isLoading ? 'animate-pulse' : ''} aria-hidden="true" />
              {isLoading ? t('playground.running') : t('playground.send')}
            </Button>
          </div>
        </div>

        {showSettings && (
          <div
            ref={advancedPanelRef}
            id="playground-advanced-settings"
            className="bg-muted/25 border-border max-h-[min(55vh,360px)] space-y-3.5 overflow-y-auto rounded-lg border p-3.5 text-xs"
          >
            <div className="space-y-1.5">
              <Label htmlFor="playground-system-prompt" className="text-xs">
                {t('playground.system-prompt')}
              </Label>
              <textarea
                id="playground-system-prompt"
                value={systemPrompt}
                onChange={(e) => onChangeSystemPrompt(e.target.value)}
                placeholder={t('playground.system-prompt-placeholder')}
                rows={2}
                className="border-input/70 bg-background placeholder:text-muted-foreground focus-visible:ring-ring flex w-full resize-y rounded-md border px-3 py-2 text-xs focus-visible:ring-2 focus-visible:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="playground-temperature" className="text-xs">
                  {t('playground.temperature')} ({temperature})
                </Label>
                <Input
                  id="playground-temperature"
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={temperature}
                  onChange={(e) => onChangeTemperature(Number.parseFloat(e.target.value) || 0.7)}
                  className="bg-background h-8 text-xs tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="playground-max-tokens" className="text-xs">
                  {t('playground.max-tokens')}
                </Label>
                <Input
                  id="playground-max-tokens"
                  type="number"
                  step="256"
                  min="64"
                  max="65536"
                  value={maxTokens}
                  onChange={(e) => onChangeMaxTokens(Number.parseInt(e.target.value, 10) || 2048)}
                  className="bg-background h-8 text-xs tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="playground-reasoning" className="text-xs">
                  {t('playground.reasoning-level')}
                </Label>
                <Select
                  value={reasoningEffort}
                  onValueChange={(val) => onChangeReasoningEffort(val as PlaygroundReasoningEffort)}
                >
                  <SelectTrigger id="playground-reasoning" className="bg-background h-8 text-xs">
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
      </div>
    </div>
  );
};
