import { createHash } from 'node:crypto';
import { nativeTrafficSessionTitleLimit, type NativeTrafficSnapshot } from '../contracts';
import {
  type ActivityRoot,
  listLocalActivityDatabases,
  readLocalActivityPromptTitle,
} from '../local-sessions';
import { readClientNativeRequests } from './request-reader';

const maxSnapshotBytes = 24 * 1024 * 1024;

export async function readNativeTrafficSnapshot(
  roots: ActivityRoot[],
  now: number,
): Promise<NativeTrafficSnapshot> {
  const candidates = await listLocalActivityDatabases(roots, 0);
  const records: NativeTrafficSnapshot['records'] = [];
  const sessionIds = new Set<string>();
  const seen = new Set<string>();
  let incomplete = false;
  let bytes = 128;
  scan: for (const { root, id } of candidates) {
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
      const recordBytes = Buffer.byteLength(JSON.stringify(record)) + 1;
      if (records.length === 100_000 || bytes + recordBytes > maxSnapshotBytes) {
        incomplete = true;
        break scan;
      }
      bytes += recordBytes;
      seen.add(recordId);
      sessionIds.add(sessionId);
      records.push(record);
    }
  }
  const sessionTitles: Record<string, string> = {};
  const titleSources = candidates.filter(({ id }) => sessionIds.has(id.toLowerCase()));
  for (let offset = 0; offset < titleSources.length && bytes < maxSnapshotBytes; offset += 16) {
    const titles = await Promise.all(
      titleSources.slice(offset, offset + 16).map(async ({ root, id }) => {
        const sessionId = id.toLowerCase();
        if (sessionTitles[sessionId]) {
          return null;
        }
        try {
          const prompt = await readLocalActivityPromptTitle(root, id);
          return prompt ? { sessionId, prompt } : null;
        } catch {
          incomplete = true;
          return null;
        }
      }),
    );
    for (const entry of titles) {
      if (!entry || sessionTitles[entry.sessionId]) {
        continue;
      }
      const { sessionId, prompt } = entry;
      let title = prompt;
      if (prompt.length > nativeTrafficSessionTitleLimit) {
        const prefix = prompt.slice(0, nativeTrafficSessionTitleLimit - 1);
        const last = [...prefix].at(-1)?.codePointAt(0);
        const completePrefix =
          last !== undefined && last >= 0xd800 && last <= 0xdfff ? prefix.slice(0, -1) : prefix;
        title = `${completePrefix.trimEnd()}…`;
      }
      const titleBytes = Buffer.byteLength(JSON.stringify({ [sessionId]: title }));
      if (bytes + titleBytes <= maxSnapshotBytes) {
        sessionTitles[sessionId] = title;
        bytes += titleBytes;
      }
    }
  }
  return { records, sessionTitles, incomplete, asOf: now };
}
