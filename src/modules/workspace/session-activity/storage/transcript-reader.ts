import { readFileSync } from 'node:fs';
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

export function readTranscriptSteps(path: string): TranscriptStep[] {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  const steps: TranscriptStep[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) {
      continue;
    }
    try {
      const parsed = transcriptStepSchema.safeParse(JSON.parse(line));
      if (parsed.success) {
        steps.push(parsed.data);
      }
    } catch {
      // A client can still be writing its last line when the snapshot is read.
    }
  }
  return steps;
}
