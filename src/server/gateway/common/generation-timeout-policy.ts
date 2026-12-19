import { getServerConfig } from '@/server/server-config';
import type { GenerationStreamTimeouts } from './generation-stream-timeout';

export const GENERATION_STREAM_TIMEOUTS: Readonly<GenerationStreamTimeouts> = Object.freeze({
  initialMs: 180_000,
  activityMs: 120_000,
  transitionMs: 180_000,
});

export function generationStreamTimeouts(timeoutMs: number): Readonly<GenerationStreamTimeouts> {
  if (
    getServerConfig()?.allow_extended_ttft_budget &&
    timeoutMs > GENERATION_STREAM_TIMEOUTS.initialMs
  ) {
    return { ...GENERATION_STREAM_TIMEOUTS, initialMs: timeoutMs };
  }
  return GENERATION_STREAM_TIMEOUTS;
}

/** Generation has its own absolute budget; maintenance and lease calls keep request_timeout. */
export function getGenerationTimeoutMs(): number {
  return (getServerConfig()?.generation_timeout ?? 270) * 1000;
}
