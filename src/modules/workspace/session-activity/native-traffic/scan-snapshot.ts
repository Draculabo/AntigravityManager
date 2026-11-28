import { createHash } from 'node:crypto';
import type { NativeTrafficSnapshot } from '../contracts';
import { type ActivityRoot, listLocalActivityDatabases } from '../local-sessions';
import { readClientNativeRequests } from './request-reader';

export async function readNativeTrafficSnapshot(
  roots: ActivityRoot[],
  now: number,
): Promise<NativeTrafficSnapshot> {
  const candidates = await listLocalActivityDatabases(roots, 0);
  const records: NativeTrafficSnapshot['records'] = [];
  const seen = new Set<string>();
  let incomplete = false;
  let bytes = 128;
  for (const { root, id } of candidates) {
    const requests = readClientNativeRequests(root.dataDir, id);
    if (!requests) {
      incomplete = true;
      continue;
    }
    for (const request of requests
      .slice()
      .sort((a, b) => (b.timestampMs ?? 0) - (a.timestampMs ?? 0))) {
      const timestamp = request.timestampMs;
      if (timestamp === null || timestamp > now) {
        incomplete = true;
        continue;
      }
      const sessionId = id.toLowerCase();
      const recordId = createHash('sha256')
        .update(sessionId)
        .update(':')
        .update(request.id)
        .digest('hex');
      if (seen.has(recordId)) {
        continue;
      }
      const record = {
        id: recordId,
        sessionId,
        storage: root.storage,
        timestamp,
        model: request.model,
        input: request.inputTokens + request.cacheReadTokens,
        cache: request.cacheReadTokens,
        output: request.outputTokens,
        thinking: request.reportedThinkingTokens ?? null,
        duration: request.durationMs === null ? null : Math.round(request.durationMs),
        status: request.status,
      };
      bytes += Buffer.byteLength(JSON.stringify(record)) + 1;
      if (records.length === 100_000 || bytes > 24 * 1024 * 1024) {
        return { records, incomplete: true, asOf: now };
      }
      seen.add(recordId);
      records.push(record);
    }
  }
  return { records, incomplete, asOf: now };
}
