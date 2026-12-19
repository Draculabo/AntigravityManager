import { z } from 'zod';

export const previewInput = z.strictObject({
  source: z.enum(['settings', 'error', 'accounts']),
  details: z.string().max(65536),
});
const sectionKey = z.enum(['error', 'environment', 'status', 'logs']);
export const previewSchema = z.strictObject({
  id: z.uuid(),
  sections: z.array(z.strictObject({ key: sectionKey, text: z.string() })).max(4),
  redactions: z.array(z.string()),
});
export type DiagnosisPreview = z.infer<typeof previewSchema>;
export const createInput = z.strictObject({
  id: z.uuid(),
  keys: z.array(sectionKey).min(1).max(4),
  reproduction: z.literal(''),
});
export const packageSchema = z.strictObject({
  id: z.uuid(),
  createdAt: z.number().int().nonnegative(),
  instruction: z.string(),
});
export type DiagnosisPackage = z.infer<typeof packageSchema>;
