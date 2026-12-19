import { z } from 'zod';

// No paths, option prefixes or automatic expansion to other Linux users.
const pair = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}:[a-z_][a-z0-9_-]{0,31}$/);
export const WslAcpTargetSchema = pair.refine((value) => !value.endsWith(':root')).nullable();
export const WslTargetsSchema = z
  .array(pair)
  .max(16)
  .refine((values) => new Set(values.map((v) => v.toLowerCase())).size === values.length);
