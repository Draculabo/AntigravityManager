import { performance as nodePerformance } from 'node:perf_hooks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  GenerationDeadlineScope,
  generationInitialTimeoutMs,
  observeGenerationStreamProgress,
  startGenerationStreamAttempt,
} from '@/server/gateway/common/generation-deadline';
import * as config from '@/server/server-config';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { GeminiUploadBudget } from '@/server/gateway/modules/gemini/gemini-upload-budget';

const policy = { initialMs: 180, activityMs: 120, transitionMs: 180 };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  // The deadline owner reads node:perf_hooks directly, outside the browser fake clock.
  vi.spyOn(nodePerformance, 'now').mockImplementation(() => Date.now());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('snapshots the first output extension for both the stream and the HTTP attempt', async () => {
  const settings = vi.spyOn(config, 'getServerConfig').mockReturnValue(DEFAULT_APP_CONFIG.proxy);
  const normal = new GenerationDeadlineScope(300000);
  settings.mockReturnValue({ ...DEFAULT_APP_CONFIG.proxy, allow_extended_ttft_budget: true });
  const extended = new GenerationDeadlineScope(300000);
  const parent = new AbortController();
  const cancelled = new GenerationDeadlineScope(300000, parent.signal);
  try {
    settings.mockReturnValue(DEFAULT_APP_CONFIG.proxy);
    for (const scope of [normal, extended, cancelled]) {
      startGenerationStreamAttempt(scope.signal);
    }
    expect(generationInitialTimeoutMs(normal.signal)).toBe(180000);
    expect(generationInitialTimeoutMs(extended.signal)).toBe(300000);
    await vi.advanceTimersByTimeAsync(180001);
    expect(normal.signal.aborted).toBe(true);
    expect(extended.signal.aborted).toBe(false);
    parent.abort();
    expect(cancelled.signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(119999);
    expect(extended.signal.aborted).toBe(true);
  } finally {
    normal.dispose();
    extended.dispose();
    cancelled.dispose();
  }
});

it('only widens the large upload allowance for slower observed throughput', () => {
  const bytes = 8_772_751;
  const budget = new GeminiUploadBudget();
  expect(budget.allowanceMs(1024)).toBe(0);
  expect(budget.allowanceMs(bytes)).toBe(123_000);
  budget.record(bytes, 10_000);
  expect(budget.allowanceMs(bytes)).toBe(123_000);
  const slow = new GeminiUploadBudget();
  slow.record(bytes, 150_000);
  expect(slow.allowanceMs(bytes)).toBe(210_000);
});

it('charges actual upload time and ignores late finishes from a previous send', async () => {
  const scope = new GenerationDeadlineScope(1000, undefined, policy);
  try {
    const stale = startGenerationStreamAttempt(scope.signal, 120);
    const finish = startGenerationStreamAttempt(scope.signal, 120);
    await vi.advanceTimersByTimeAsync(80);
    finish?.();
    await vi.advanceTimersByTimeAsync(179);
    expect(scope.signal.aborted).toBe(false);
    stale?.();
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.signal.aborted).toBe(true);
  } finally {
    scope.dispose();
  }
});

it('bounds an unfinished upload by the original generation deadline', async () => {
  const scope = new GenerationDeadlineScope(250, undefined, policy);
  try {
    startGenerationStreamAttempt(scope.signal, 120);
    await vi.advanceTimersByTimeAsync(249);
    expect(scope.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.signal.aborted).toBe(true);
  } finally {
    scope.dispose();
  }
});

it('allows one transition interval after thinking stops and resets it on real progress', async () => {
  const scope = new GenerationDeadlineScope(1000, undefined, policy);
  try {
    observeGenerationStreamProgress(scope.signal, 'thinking_only');
    await vi.advanceTimersByTimeAsync(121);
    expect(scope.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(170);
    expect(scope.signal.aborted).toBe(false);
    observeGenerationStreamProgress(scope.signal, 'output_started');
    await vi.advanceTimersByTimeAsync(120);
    expect(scope.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(180);
    expect(scope.signal.aborted).toBe(true);
    expect(scope.signal.reason).toMatchObject({ name: 'GenerationDeadlineExceededError' });
  } finally {
    scope.dispose();
  }
  expect(vi.getTimerCount()).toBe(0);
});

it('caps the transition at the original total request deadline', async () => {
  const scope = new GenerationDeadlineScope(200, undefined, policy);
  try {
    observeGenerationStreamProgress(scope.signal, 'thinking_only');
    await vi.advanceTimersByTimeAsync(199);
    expect(scope.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.signal.aborted).toBe(true);
  } finally {
    scope.dispose();
  }
  expect(vi.getTimerCount()).toBe(0);
});

it('does not restart the initial phase for metadata-only waiting observations', async () => {
  const scope = new GenerationDeadlineScope(1000, undefined, policy);
  try {
    observeGenerationStreamProgress(scope.signal, 'waiting_for_output');
    await vi.advanceTimersByTimeAsync(150);
    observeGenerationStreamProgress(scope.signal, 'waiting_for_output');
    await vi.advanceTimersByTimeAsync(30);
    expect(scope.signal.aborted).toBe(true);
  } finally {
    scope.dispose();
  }
});

it('cancels and disposes phase waits when the caller disconnects', async () => {
  const caller = new AbortController();
  const scope = new GenerationDeadlineScope(1000, caller.signal, policy);
  observeGenerationStreamProgress(scope.signal, 'thinking_only');
  caller.abort(new Error('Caller closed'));
  expect(scope.signal.reason).toBe(caller.signal.reason);
  scope.dispose();
  expect(vi.getTimerCount()).toBe(0);
});
