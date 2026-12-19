import type { GenerationStreamPhase } from '../../../modules/proxy-gateway/antigravity/GenerationOutputState';

export interface GenerationStreamTimeouts {
  initialMs: number;
  activityMs: number;
  transitionMs: number;
}

/** A request owner bounds every phase; heartbeats never invoke observe. */
export class GenerationStreamTimeout {
  private phase: GenerationStreamPhase | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly timeouts: GenerationStreamTimeouts,
    private readonly remainingMs: () => number,
    private readonly expire: () => void,
  ) {}

  startAttempt(uploadMs = 0): (() => void) | undefined {
    if (this.closed) {
      return;
    }
    this.phase = 'waiting_for_output';
    this.arm(this.timeouts.initialMs + uploadMs, false);
    if (uploadMs > 0) {
      const waiting = this.timer;
      return () => {
        // Late finishes from an earlier attempt must not renew a retry or an activity timer.
        if (!this.closed && this.timer === waiting) {
          this.arm(this.timeouts.initialMs, false);
        }
      };
    }
  }

  observe(phase: GenerationStreamPhase): void {
    if (this.closed || (phase === 'waiting_for_output' && this.phase !== undefined)) {
      return;
    }
    this.phase = phase;
    this.arm(
      phase === 'waiting_for_output' ? this.timeouts.initialMs : this.timeouts.activityMs,
      false,
    );
  }

  dispose(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }

  private arm(timeout: number, transition: boolean): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        if (this.closed) {
          return;
        }
        if (this.remainingMs() <= 0 || this.phase === 'waiting_for_output' || transition) {
          this.expire();
          return;
        }
        this.arm(this.timeouts.transitionMs, true);
      },
      Math.max(0, Math.min(timeout, this.remainingMs())),
    );
    this.timer.unref?.();
  }
}
