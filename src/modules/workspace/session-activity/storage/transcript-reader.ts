import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { z } from 'zod';
import { readModelSelectionNotice } from './transcript-envelope';

const nullableText = z
  .string()
  .nullish()
  .catch(null)
  .transform((value) => value ?? null);
const tokenCount = z
  .union([z.number(), z.string()])
  .transform(Number)
  .pipe(z.number().nonnegative())
  .catch(0);

const toolCallSchema = z.object({
  name: z.string().catch('tool'),
  args: z.record(z.string(), z.unknown()).catch({}),
});

const transcriptStepSchema = z
  .object({
    type: z.string(),
    step_index: z.number().int().nonnegative(),
    content: nullableText,
    model: nullableText,
    created_at: nullableText,
    input_tokens: tokenCount,
    cache_read_tokens: tokenCount,
    output_tokens: tokenCount,
    tool_calls: z.array(toolCallSchema.catch({ name: 'tool', args: {} })).catch([]),
  })
  .transform((step) => ({
    ...step,
    model:
      step.model?.trim() ||
      (step.type === 'USER_INPUT' ? readModelSelectionNotice(step.content) : null),
  }));

export type TranscriptStep = z.output<typeof transcriptStepSchema>;
export type TranscriptToolCall = z.output<typeof toolCallSchema>;

export interface TranscriptCursor {
  identity: string;
  version: string;
  byteOffset: number;
  tail: Buffer;
  pending: Buffer;
  steps: TranscriptStep[];
}

export function createTranscriptCursor(): TranscriptCursor {
  return {
    identity: '',
    version: '',
    byteOffset: 0,
    tail: Buffer.alloc(0),
    pending: Buffer.alloc(0),
    steps: [],
  };
}

function parseLine(line: string): TranscriptStep | undefined {
  if (!line.trim()) {
    return undefined;
  }
  try {
    return transcriptStepSchema.safeParse(JSON.parse(line)).data;
  } catch {
    return undefined;
  }
}

function stepKey(step: TranscriptStep): string {
  return JSON.stringify(step);
}

export function readTranscriptSteps(path: string): TranscriptStep[] {
  try {
    return readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line) => parseLine(line) ?? []);
  } catch {
    return [];
  }
}

export function readTranscriptStepsIncremental(
  path: string,
  cursor: TranscriptCursor,
): TranscriptStep[] {
  let handle: number | undefined;
  try {
    handle = openSync(path, 'r');
    const stat = fstatSync(handle, { bigint: true });
    const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
    const version = `${stat.mtimeNs}:${stat.ctimeNs}`;
    const size = Number(stat.size);
    if (identity === cursor.identity && size === cursor.byteOffset && version === cursor.version) {
      return cursor.steps;
    }

    // A client can truncate and regrow the same file between polls.
    let append = identity === cursor.identity && size > cursor.byteOffset;
    if (append && cursor.tail.length) {
      const check = Buffer.alloc(cursor.tail.length);
      append =
        readSync(handle, check, 0, check.length, cursor.byteOffset - check.length) ===
          check.length && check.equals(cursor.tail);
    }
    const start = append ? cursor.byteOffset : 0;
    const bytes = Buffer.alloc(size - start);
    for (let offset = 0; offset < bytes.length; ) {
      const count = readSync(handle, bytes, offset, bytes.length - offset, start + offset);
      if (!count) {
        return [];
      }
      offset += count;
    }
    const data = append && cursor.pending.length ? Buffer.concat([cursor.pending, bytes]) : bytes;
    const boundary = data.lastIndexOf(10) + 1;
    const steps = append ? cursor.steps : [];
    const seen = new Set(steps.map(stepKey));
    const appendStep = (step: TranscriptStep | undefined) => {
      if (!step) {
        return;
      }
      const key = stepKey(step);
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      steps.push(step);
    };
    for (const line of data.toString('utf8', 0, boundary).split('\n')) {
      appendStep(parseLine(line));
    }
    const tail = data.subarray(boundary);
    const last = parseLine(tail.toString('utf8'));
    appendStep(last);
    cursor.pending = last ? Buffer.alloc(0) : Buffer.from(tail);
    cursor.steps = steps;
    cursor.identity = identity;
    cursor.version = version;
    cursor.byteOffset = size;
    const suffix = bytes.subarray(-256);
    cursor.tail =
      append && suffix.length < 256
        ? Buffer.from(Buffer.concat([cursor.tail, suffix]).subarray(-256))
        : Buffer.from(suffix);
    return steps;
  } catch {
    return [];
  } finally {
    if (handle !== undefined) {
      closeSync(handle);
    }
  }
}
