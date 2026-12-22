import { isAbsolute } from 'node:path';
import { z } from 'zod';

export const inputByteLimit = 2 * 1024 * 1024;
// A normalized child can gain an explicit null role. Keep room for it and prior observations.
export const liveSnapshotByteLimit = 2 * inputByteLimit;
const accountHistoryBytes = 32 * 1024;
export const liveTimestamp = z.number().int().nonnegative();
export const liveSubagentStatus = z.enum(['running', 'completed']);
const storage = z.enum(['app', 'ide', 'cli']);
const channel = z.enum(['hook', 'status']);
const lifecycleState = z.enum(['running', 'waiting', 'completed']);
const hexDigits = '0123456789abcdef';
const conversationIdGroupLengths = [8, 4, 4, 4, 12];
const toolActionCharacters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:/-';

export const liveConversationId = z
  .string()
  .length(36)
  .refine((value) => {
    const groups = value.split('-');
    return (
      groups.length === conversationIdGroupLengths.length &&
      groups.every(
        (group, index) =>
          group.length === conversationIdGroupLengths[index] &&
          Array.from(group).every((character) => hexDigits.includes(character)),
      )
    );
  });
export const liveToolAction = z
  .string()
  .min(1)
  .max(96)
  .refine((value) =>
    Array.from(value).every((character) => toolActionCharacters.includes(character)),
  );
export const liveAccountEmail = z.email().max(254);

export const liveSnapshotSchema = z.object({
  storage: storage.nullable(),
  channel,
  conversationId: liveConversationId,
  updatedAt: liveTimestamp,
  stateObservedAt: liveTimestamp.nullable(),
  state: lifecycleState.nullable(),
  workspacePath: z.string().max(1024).refine(isAbsolute).nullable(),
  action: liveToolAction.nullable(),
  accountObservations: z.array(
    z.object({ accountEmail: liveAccountEmail, observedAt: liveTimestamp }),
  ),
  subagents: z
    .array(
      z.object({
        name: z.string().max(96),
        role: z.string().max(96).nullable().default(null),
        status: liveSubagentStatus,
      }),
    )
    .nullable(),
  context: z
    .object({ used: liveTimestamp, limit: liveTimestamp.positive() })
    .nullable()
    .default(null),
});

export type LiveSnapshot = z.infer<typeof liveSnapshotSchema>;

const liveSnapshotFilenameParts = z.tuple([
  storage.or(z.literal('unknown')),
  liveConversationId,
  channel,
  z.literal('json'),
]);

export function isLiveSnapshotFilename(filename: string): boolean {
  return liveSnapshotFilenameParts.safeParse(filename.split('.')).success;
}

export function liveSnapshotFilename(
  snapshot: Pick<LiveSnapshot, 'storage' | 'conversationId' | 'channel'>,
) {
  return [snapshot.storage ?? 'unknown', snapshot.conversationId, snapshot.channel, 'json'].join(
    '.',
  );
}

export function recentAccountHistory(history: LiveSnapshot['accountObservations']) {
  let bytes = 2;
  let start = history.length;
  while (start > 0) {
    const size =
      Buffer.byteLength(JSON.stringify(history[start - 1])) + Number(start < history.length);
    if (bytes + size > accountHistoryBytes) {
      break;
    }
    bytes += size;
    start--;
  }
  return history.slice(start);
}
