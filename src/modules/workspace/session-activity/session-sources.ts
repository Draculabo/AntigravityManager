import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readConversationDatabase } from './storage/conversation-database';
import { acceptsDatabase, acceptsSession, inspectFile } from './storage/session-files';
import { readTranscriptSteps, type TranscriptStep } from './storage/transcript-reader';

const mib = 1024 * 1024;

function indexSteps(path: string | null): Map<string, TranscriptStep> {
  const keyed = new Map<string, TranscriptStep>();
  if (!path) {
    return keyed;
  }
  const occurrences = new Map<string, number>();
  for (const step of readTranscriptSteps(path)) {
    const base = `${step.step_index}:${step.type}`;
    const occurrence = occurrences.get(base) ?? 0;
    occurrences.set(base, occurrence + 1);
    keyed.set(`${base}:${occurrence}`, step);
  }
  return keyed;
}

function mergeTranscripts(compactPath: string | null, fullPath: string | null): TranscriptStep[] {
  const compact = indexSteps(compactPath);
  const full = indexSteps(fullPath);
  if (!compact.size) {
    return [...full.values()];
  }
  // The compact transcript preserves tool/result order. Fuller text can replace a matched message.
  const steps = [...compact].map(([key, step]) => {
    const content = full.get(key)?.content;
    if (
      (step.type === 'USER_INPUT' || step.type === 'PLANNER_RESPONSE') &&
      content &&
      content.length > (step.content?.length ?? 0)
    ) {
      return { ...step, content };
    }
    return step;
  });
  const tail = steps.at(-1)?.step_index ?? -1;
  for (const [key, step] of full) {
    if (!compact.has(key) && step.step_index > tail) {
      steps.push(step);
    }
  }
  return steps;
}

export function readSessionSources(appDataDir: string, id: string, compactOnly: boolean) {
  if (!acceptsSession(appDataDir, id) || !lstatSync(appDataDir).isDirectory()) {
    return null;
  }
  const root = realpathSync(appDataDir);
  const brain = join(root, 'brain', id);
  const logs = join(brain, '.system_generated', 'logs');
  const compactPath = join(logs, 'transcript.jsonl');
  const fullPath = join(logs, 'transcript_full.jsonl');
  const compact = inspectFile(compactPath, 16 * mib) === 'usable' ? compactPath : null;
  const full = inspectFile(fullPath, 16 * mib) === 'usable' ? fullPath : null;
  if (!compact && !full) {
    return null;
  }
  const transcriptSteps =
    compactOnly && compact ? readTranscriptSteps(compact) : mergeTranscripts(compact, full);
  const taskPath = join(brain, 'task.md');
  const task = inspectFile(taskPath, mib);
  const includeMetadata = task !== 'unusable' && acceptsDatabase(root, id);
  let checklist: { markdown: string; updatedAtMs: number } | null = null;
  if (includeMetadata && task === 'usable') {
    try {
      checklist = {
        markdown: readFileSync(taskPath, 'utf8'),
        updatedAtMs: lstatSync(taskPath).mtimeMs,
      };
    } catch {
      // A client can replace the checklist while its transcript remains available.
    }
  }
  return {
    transcriptSteps,
    includeMetadata,
    database: includeMetadata ? readConversationDatabase(root, id) : null,
    checklist,
  };
}
