import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export const openAIChatCandidateCount = z.number().int().positive().max(2_147_483_647);

const effort = z.string().nullish();
const generationControls = z.object({
  n: openAIChatCandidateCount.nullish(),
  stop: z.union([z.string(), z.array(z.string())]).nullish(),
  reasoning_effort: effort,
  reasoningEffort: effort,
  thinkingLevel: effort,
  thinking_level: effort,
});

export type OpenAIChatGenerationControlsInput = z.input<typeof generationControls>;

export function readOpenAIChatGenerationControls(body: object) {
  const result = generationControls.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new BadRequestException(`${issue.path.join('.')}: ${issue.message}`);
  }
  const { n, stop, reasoning_effort, reasoningEffort, thinkingLevel, thinking_level } = result.data;
  const reasoning = reasoning_effort ?? reasoningEffort ?? thinkingLevel ?? thinking_level;
  return {
    ...(n != null ? { n } : {}),
    ...(stop != null ? { stop: typeof stop === 'string' ? [stop] : stop } : {}),
    ...(reasoning != null ? { reasoning_effort: reasoning } : {}),
  };
}
