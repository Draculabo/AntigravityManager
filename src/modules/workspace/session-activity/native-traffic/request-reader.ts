import { z } from 'zod';
import { redactDiagnosticText } from '@/shared/observability/sentryPrivacy';
import { projectGenerationEvents } from '../projection/generation-requests';
import { sessionTimestamp } from '../session-timestamp';
import { readSessionDatabase } from '../storage/session-files';

const count = z.number().finite().nonnegative();

const nativeRequests = z.array(
  z.object({
    id: z.string().min(1).max(512),
    timestampMs: sessionTimestamp,
    inputTokens: count,
    cacheReadTokens: count,
    outputTokens: count,
    model: z
      .string()
      .max(256)
      .transform((value) => redactDiagnosticText(value.trim()) || null),
    reportedThinkingTokens: count.nullish(),
    durationMs: count.nullable(),
    status: z.enum(['recorded', 'success', 'error']),
  }),
);

export function readClientNativeRequests(root: string, id: string) {
  try {
    const database = readSessionDatabase(root, id);
    if (!database) {
      return null;
    }
    return nativeRequests.safeParse(projectGenerationEvents(database, id)).data ?? null;
  } catch {
    return null;
  }
}
