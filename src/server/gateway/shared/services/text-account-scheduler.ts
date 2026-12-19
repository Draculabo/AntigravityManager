import { HttpStatus } from '@nestjs/common';
import { getQuotaModelFamilyId } from '@/modules/cloud-account/utils/quota-model-families';
import type { CloudAccount } from '@/modules/cloud-account/types';
import { getServerConfig } from '@/server/server-config';
import { ProxyAccountUnavailableError } from '../../common/exceptions/proxy-account-unavailable.exception';
import { throwIfRequestAborted } from '../../common/request-cancellation';

interface Ticket {
  model: string;
  at: number;
}

interface Usage {
  active: number;
  tickets: Ticket[];
}

export interface TextPermit {
  dispatch(): void;
  release(): void;
}

function limit(name: string, configured = 0): number {
  const raw = process.env['ABV_TEXT_' + name];
  return raw && /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : configured;
}

function saturation(ms: number) {
  return new ProxyAccountUnavailableError({
    status: HttpStatus.TOO_MANY_REQUESTS,
    retryAfterSeconds: Math.max(1, Math.ceil(ms / 1000)),
  });
}

function windowWait(tickets: Ticket[], cap: number, now: number): number {
  return cap && tickets.length >= cap ? tickets[tickets.length - cap].at + 60000 - now : 0;
}

interface TextLimits {
  model: string;
  concurrency: number;
  rpm: number;
  modelRpm: number;
}

function reserve(usage: Usage, { model, rpm, modelRpm }: TextLimits) {
  const at = performance.now();
  usage.tickets = usage.tickets.filter((t) => t.at + 60000 > at);
  const wait = Math.max(
    windowWait(usage.tickets, rpm, at),
    modelRpm
      ? windowWait(
          usage.tickets.filter((t) => t.model === model),
          modelRpm,
          at,
        )
      : 0,
  );
  if (wait > 0) {
    return wait;
  }
  const ticket = { model, at };
  if (rpm || modelRpm) {
    usage.tickets.push(ticket);
  }
  return ticket;
}

export class TextAccountScheduler {
  private readonly usage = new Map<string, Usage>();
  private readonly waiters = new Set<() => void>();

  async acquire(
    first: CloudAccount,
    requestedModel: string,
    next: (busy: string[]) => Promise<CloudAccount | null>,
    signal?: AbortSignal,
  ) {
    const config = getServerConfig()?.text_scheduler;
    const concurrency = limit('PER_ACCOUNT_CONCURRENCY', config?.per_account_concurrency);
    const rpm = limit('PER_ACCOUNT_RPM', config?.per_account_rpm);
    const modelRpm = limit('PER_ACCOUNT_MODEL_RPM', config?.per_account_model_rpm);
    if (!concurrency && !rpm && !modelRpm) {
      return { token: first, permit: undefined };
    }
    const model = getQuotaModelFamilyId(requestedModel.trim());
    const limits = { model, concurrency, rpm, modelRpm };
    const deadline =
      performance.now() + 1000 * limit('SATURATION_WAIT_SECONDS', config?.saturation_wait_seconds);
    let candidate: CloudAccount | null = first;
    const busy = new Set<string>();
    let retry = Infinity;
    while (true) {
      throwIfRequestAborted(signal);
      if (candidate && !busy.has(candidate.id)) {
        const id = candidate.id;
        const now = performance.now();
        const admission = this.tryAcquire(id, limits, signal);
        if (!('retryMs' in admission)) {
          return { token: candidate, permit: admission };
        }
        busy.add(id);
        retry = Math.min(retry, now + admission.retryMs);
        candidate = await next([...busy]);
        continue;
      }
      const now = performance.now();
      if (!busy.size || now >= deadline) {
        throw saturation(Number.isFinite(retry) ? retry - now : 1000);
      }
      await this.wait(Math.min(1000, deadline - now, retry - now), signal);
      throwIfRequestAborted(signal);
      retry = Infinity;
      busy.clear();
      candidate = await next([]);
    }
  }

  private tryAcquire(
    id: string,
    limits: TextLimits,
    signal?: AbortSignal,
  ): TextPermit | { retryMs: number } {
    const usage: Usage = this.usage.get(id) ?? { active: 0, tickets: [] };
    if (limits.concurrency && usage.active >= limits.concurrency) {
      return { retryMs: 1000 };
    }
    const reservation = reserve(usage, limits);
    if (typeof reservation === 'number') {
      return { retryMs: reservation };
    }

    this.usage.set(id, usage);
    usage.active++;
    let dispatched = false;
    let released = false;
    const { usage: accounts, waiters } = this;
    const permit: TextPermit = {
      dispatch() {
        throwIfRequestAborted(signal);
        if (dispatched) {
          const extra = reserve(usage, limits);
          if (typeof extra === 'number') {
            throw saturation(extra);
          }
        }
        dispatched = true;
      },
      release() {
        if (released) {
          return;
        }
        released = true;
        signal?.removeEventListener('abort', permit.release);
        usage.active--;
        if (!dispatched) {
          usage.tickets = usage.tickets.filter((t) => t !== reservation);
        }
        if (!usage.active && !usage.tickets.length) {
          accounts.delete(id);
        }
        for (const wake of waiters) {
          wake();
        }
      },
    };
    signal?.addEventListener('abort', permit.release, { once: true });
    return permit;
  }

  private wait(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve) => {
      const waiters = this.waiters;
      function wake() {
        clearTimeout(timer);
        waiters.delete(wake);
        signal?.removeEventListener('abort', wake);
        resolve();
      }
      const timer = setTimeout(wake, Math.max(1, ms));
      waiters.add(wake);
      signal?.addEventListener('abort', wake, { once: true });
    });
  }
}
