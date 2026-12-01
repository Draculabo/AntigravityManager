import { BadRequestException } from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { z } from 'zod';
import type {
  OpenAIChatRequest,
  OpenAIChatResponse,
} from '../../common/interfaces/request-interfaces';
import { inheritObservableFlowControl } from '../../common/observable-flow-control';

const unsignedInteger = z.number().int().min(0).max(0xffff_ffff).nullish();
const outputLimits = [
  'max_tokens',
  'max_completion_tokens',
  'maxCompletionTokens',
  'maxTokens',
  'max_output_tokens',
  'maxOutputTokens',
] as const;

const requestSchema = z.object({
  model: z.string(),
  prompt: z.unknown().optional(),
  max_tokens: unsignedInteger,
  max_completion_tokens: unsignedInteger,
  maxCompletionTokens: unsignedInteger,
  maxTokens: unsignedInteger,
  max_output_tokens: unsignedInteger,
  maxOutputTokens: unsignedInteger,
  n: unsignedInteger,
  stop: z.union([z.string(), z.array(z.string())]).nullish(),
  seed: z.number().int().nullish(),
  temperature: z.number().nullish(),
  top_p: z.number().nullish(),
  presence_penalty: z.number().nullish(),
  frequency_penalty: z.number().nullish(),
  stream: z.boolean().optional(),
  session_id: z.string().nullish(),
});

export function parseLegacyCompletionRequest(value: unknown): OpenAIChatRequest {
  const parsed = requestSchema.safeParse(value);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    throw new BadRequestException(
      field ? `Invalid or missing '${String(field)}'` : 'Invalid request',
    );
  }
  const body = parsed.data;
  const suppliedLimits = outputLimits.filter((field) => body[field] !== undefined);
  if (suppliedLimits.length > 1) {
    throw new BadRequestException('Provide only one output token limit');
  }
  const limitField = suppliedLimits[0];
  let prompt = '';
  if (typeof body.prompt === 'string') {
    prompt = body.prompt;
  } else if (Array.isArray(body.prompt)) {
    prompt = body.prompt.filter((value): value is string => typeof value === 'string').join('\n');
  } else if (body.prompt !== undefined) {
    prompt = JSON.stringify(body.prompt);
  }

  return {
    model: body.model,
    messages: [{ role: 'user', content: prompt }],
    max_tokens: limitField ? (body[limitField] ?? undefined) : undefined,
    temperature: body.temperature ?? undefined,
    top_p: body.top_p ?? undefined,
    presence_penalty: body.presence_penalty ?? undefined,
    frequency_penalty: body.frequency_penalty ?? undefined,
    seed: body.seed ?? undefined,
    n: body.n ?? undefined,
    stop: typeof body.stop === 'string' ? [body.stop] : (body.stop ?? undefined),
    stream: body.stream,
    ...(body.session_id ? { extra: { session_id: body.session_id } } : {}),
  };
}

export function toLegacyCompletionResponse(response: OpenAIChatResponse) {
  return {
    id: response.id,
    object: 'text_completion',
    created: response.created,
    model: response.model,
    choices: response.choices.map(({ message, index, finish_reason }) => ({
      text: typeof message.content === 'string' ? message.content : '',
      index,
      logprobs: null,
      finish_reason: finish_reason ?? null,
    })),
    usage: response.usage,
  };
}

const streamChunkSchema = z.object({
  object: z.literal('chat.completion.chunk'),
  id: z.string(),
  created: z.number(),
  model: z.string(),
  choices: z.array(
    z.object({
      index: z.number(),
      delta: z.object({
        content: z.string().nullish(),
        reasoning_content: z.string().nullish(),
      }),
      finish_reason: z.string().nullable(),
    }),
  ),
  usage: z.unknown().optional(),
});
const streamErrorSchema = z.object({ error: z.object({}) });
const done = 'data: [DONE]\n\n';

/** Projects gateway-generated Chat frames while retaining upstream flow control. */
export function toLegacyCompletionStream(source: Observable<string>): Observable<string> {
  const output = source.pipe(
    map((frame) => {
      if (!frame.startsWith('data: {')) {
        return frame;
      }
      const payload: unknown = JSON.parse(frame.slice('data: '.length));
      const chunk = streamChunkSchema.safeParse(payload);
      if (!chunk.success) {
        return streamErrorSchema.safeParse(payload).success ? frame + done : frame;
      }
      const { id, created, model, choices, usage } = chunk.data;
      const textChoices = choices.map(({ index, delta, finish_reason }) => ({
        text: (delta.reasoning_content ?? '') + (delta.content ?? ''),
        index,
        logprobs: null,
        finish_reason,
      }));
      if (usage && textChoices.length === 0) {
        textChoices.push({ text: '', index: 0, logprobs: null, finish_reason: null });
      }
      return `data: ${JSON.stringify({
        id: id.replace(/^chatcmpl-/u, 'cmpl-'),
        object: 'text_completion',
        created,
        model,
        choices: textChoices,
        ...(usage ? { usage } : {}),
      })}\n\n`;
    }),
  );
  return inheritObservableFlowControl(source, output);
}
