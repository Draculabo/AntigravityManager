import { z } from 'zod';

export const sessionTimestamp = z.unknown().transform((value) => {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 8.64e15
    ? Math.trunc(value)
    : null;
});
