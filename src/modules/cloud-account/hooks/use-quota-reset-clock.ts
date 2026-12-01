import { useEffect, useState } from 'react';

/** One cancellable timer per section, sampling on observation changes or at reset boundaries. */
export function useQuotaResetClock(resetTimes: string[], observationRevision?: string): number {
  const [clock, setClock] = useState(() => ({ now: Date.now(), observationRevision }));
  const { now } = clock;
  const observationChanged = clock.observationRevision !== observationRevision;
  // A derived boundary avoids rescheduling when callers rebuild equivalent bucket lists.
  const boundaries = resetTimes.map((value) => Date.parse(value)).filter(Number.isFinite);
  const nextReset = boundaries.reduce(
    (next, value) => (value > now ? Math.min(next, value) : next),
    Infinity,
  );

  useEffect(() => {
    if (!observationChanged && !Number.isFinite(nextReset)) {
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      // Browsers clamp longer timeouts to an immediate callback. Preserve distant boundaries.
      const delay = observationChanged
        ? 0
        : Math.min(2_147_483_647, Math.max(0, nextReset - Date.now()));
      timer = setTimeout(() => {
        const current = Date.now();
        if (!observationChanged && current < nextReset) {
          // Also retain the timer after clock rollback to the existing React state value.
          wait();
          return;
        }
        setClock({ now: current, observationRevision });
      }, delay);
    };
    wait();
    return () => clearTimeout(timer);
  }, [nextReset, now, observationChanged, observationRevision]);

  return now;
}
