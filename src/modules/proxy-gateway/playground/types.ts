export interface PromptPreset {
  id: string;
  titleKey: string;
  promptKey: string;
  systemPrompt?: string;
}

export const PLAYGROUND_PRESETS: PromptPreset[] = [
  {
    id: 'hello',
    titleKey: 'playground.presets.hello',
    promptKey: 'playground.preset-prompts.hello',
  },
  {
    id: 'reasoning',
    titleKey: 'playground.presets.reasoning',
    promptKey: 'playground.preset-prompts.reasoning',
  },
  {
    id: 'identity',
    titleKey: 'playground.presets.identity',
    promptKey: 'playground.preset-prompts.identity',
  },
  {
    id: 'code',
    titleKey: 'playground.presets.code',
    promptKey: 'playground.preset-prompts.code',
  },
];

export type BenchmarkItemStatus = 'idle' | 'running' | 'success' | 'error' | 'skipped';

export interface BenchmarkSample {
  status: 'success' | 'error';
  durationMs?: number;
  firstReasoningDeltaMs?: number;
  firstTextDeltaMs?: number;
  generationTokensPerSec?: number;
  e2eTokensPerSec?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  httpStatus?: number;
  content?: string;
  thinkingContent?: string;
  error?: string;
}

export interface BenchmarkModelRow {
  modelId: string;
  modelName: string;
  quotaPercentage?: number;
  status: BenchmarkItemStatus;
  samples: BenchmarkSample[];
  medianFirstTextMs?: number;
  p95FirstTextMs?: number;
  medianGenerationTokensPerSec?: number;
  p95GenerationTokensPerSec?: number;
}
