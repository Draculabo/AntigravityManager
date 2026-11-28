import { expect, it } from 'vitest';
import { estimateSessionCost } from '@/modules/workspace/session-activity/session-cost';
import {
  contextModelLabel,
  sessionModelFamily,
  subagentModelLabel,
} from '@/modules/workspace/session-activity/session-model';

const usage = { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000 };

it.each([
  ['Gemini 3.8 Flash (High)', undefined, 9.15],
  ['Gemini 4 Argon (Medium)', undefined, 24.2],
  ['Claude Sonnet 4.6 (Thinking)', undefined, 18.3],
  ['Orchestrator (Claude Sonnet 4.6)', 'planner', 18.3],
  ['Orchestrator (Gemini 3.8 Flash)', 'planner', 9.15],
  ['Orchestrator (Gemini 4 Carbon)', 'execution', 9.075],
] as const)('estimates %s with standard rates and separate cache usage', (model, role, cost) => {
  expect(estimateSessionCost([{ ...usage, model, role }])).toBeCloseTo(cost);
});

it('keeps usage without a reference price out of the estimate', () => {
  expect(estimateSessionCost([{ ...usage, model: 'Unlisted model' }])).toBeNull();
});

it('preserves session grouping for recorded model labels', () => {
  expect(sessionModelFamily('Claude Sonnet 4.6 (Thinking)')).toBe('claude-sonnet-4-6');
  expect(sessionModelFamily('Claude Opus 4.6 (Thinking)')).toBe('claude-opus-4-6');
  expect(sessionModelFamily('Orchestrator (Gemini 4 Neon High)')).toBe(
    'gemini-pro-orchestrator-neon',
  );
  expect(sessionModelFamily('gemini-4-carbon-extra-high')).toBe('gemini-4-carbon');
});

it('keeps the existing compact labels for context and subagents', () => {
  expect(contextModelLabel('Gemini 4 Hydrogen (High)')).toBe('Hydrogen');
  expect(contextModelLabel('Claude Sonnet 4.6-HIGH')).toBe('Claude Sonnet 4.6');
  expect(subagentModelLabel('Gemini 3.1 Flash Lite (Low)')).toBe('3.1 Flash Lite');
  expect(subagentModelLabel('Gemini Pro Orchestrator (Carbon)')).toBe('Orchestrator');
  expect(subagentModelLabel('gpt-oss-120b-medium')).toBe('GPT-OSS 120B-MEDIUM');
});
