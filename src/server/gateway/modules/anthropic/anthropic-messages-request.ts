import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import type {
  AnthropicChatRequest,
  AnthropicContent,
} from '../../common/interfaces/request-interfaces';

const model = z.string().trim().min(1);
const envelope = z.looseObject({ model, messages: z.array(z.unknown()) });
const countEnvelope = z.looseObject({
  model: model.optional(),
  messages: z.union([z.array(z.unknown()), z.string()]),
});
const base64 = z.looseObject({
  type: z.literal('base64'),
  media_type: z.string(),
  data: z.string(),
});
const remoteMedia = z.looseObject({
  type: z.literal('url'),
  media_type: z.string(),
  url: z.string(),
});
const audioOrVideo = z.union([base64, remoteMedia]);
const content: z.ZodType<AnthropicContent> = z.discriminatedUnion('type', [
  z.looseObject({ type: z.literal('text'), text: z.string() }),
  z.looseObject({
    type: z.literal('thinking'),
    thinking: z.string(),
    signature: z.string().optional(),
  }),
  z.looseObject({ type: z.literal('redacted_thinking'), data: z.string() }),
  z.looseObject({ type: z.literal('image'), source: base64 }),
  z.looseObject({ type: z.literal('document'), source: base64, title: z.string().optional() }),
  z.looseObject({ type: z.literal('audio'), source: audioOrVideo }),
  z.looseObject({ type: z.literal('video'), source: audioOrVideo }),
  z.looseObject({
    type: z.literal('tool_use'),
    id: z.string(),
    name: z.string(),
    input: z.record(z.string(), z.unknown()).default({}),
    signature: z.string().optional(),
  }),
  z.looseObject({
    type: z.literal('tool_result'),
    tool_use_id: z.string(),
    content: z.union([z.string(), z.array(z.lazy(() => content))]).default(''),
    is_error: z.boolean().optional(),
  }),
]);
const unsigned = z.number().int().min(0).max(0xffff_ffff).nullish();
const optionalText = z.string().nullish();
const effortAlias = z.union([z.string(), z.number().int()]).nullish();
const controlMessage = z.object({
  role: z.string().toLowerCase().pipe(z.literal('system')),
  output_config: z.object({ effort: optionalText }),
  content: z.unknown().optional(),
});

function applyEffortControls(input: unknown) {
  const parsed = countEnvelope.safeParse(input);
  if (!parsed.success || !Array.isArray(parsed.data.messages)) {
    return input;
  }
  let effort: string | undefined;
  const messages: unknown[] = [];
  for (const message of parsed.data.messages) {
    const control = controlMessage.safeParse(message);
    if (!control.success) {
      messages.push(message);
      continue;
    }
    const level = control.data.output_config.effort?.trim();
    if (level) {
      effort = level.toLowerCase();
    }
    const value = control.data.content;
    if (value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)) {
      messages.push(message);
    }
  }
  return { ...parsed.data, messages, ...(effort ? { output_config: { effort } } : {}) };
}

const bodySchema = z.object({
  model,
  messages: z.array(
    z.looseObject({ role: z.string(), content: z.union([z.string(), z.array(content)]) }),
  ),
  system: z
    .union([z.string(), z.array(z.looseObject({ type: z.string(), text: z.string() }))])
    .nullish(),
  max_tokens: unsigned,
  maxTokens: unsigned,
  max_completion_tokens: unsigned,
  maxCompletionTokens: unsigned,
  tools: z
    .array(
      z.looseObject({
        name: z.string(),
        description: z.string().optional(),
        input_schema: z.record(z.string(), z.unknown()).optional(),
        type: z.string().optional(),
      }),
    )
    .nullish(),
  tool_choice: z
    .union([
      z.string(),
      z.looseObject({
        type: z.string(),
        name: z.string().optional(),
        function: z.object({ name: z.string() }).optional(),
      }),
    ])
    .nullish(),
  thinking: z
    .object({
      type: z.string(),
      budget_tokens: unsigned,
      budgetTokens: unsigned,
      max_tokens: unsigned,
      maxTokens: unsigned,
      budget: unsigned,
      effort: optionalText,
    })
    .nullish(),
  output_config: z.object({ effort: optionalText }).nullish(),
  thinkingLevel: effortAlias,
  thinking_level: effortAlias,
  reasoning_effort: effortAlias,
  reasoningEffort: effortAlias,
  effort: effortAlias,
  temperature: z.number().nullish(),
  top_p: z.number().nullish(),
  top_k: unsigned,
  size: optionalText,
  quality: optionalText,
  metadata: z.record(z.string(), z.unknown()).nullish(),
  stream: z.boolean().optional(),
});
const structuredCountSchema = bodySchema
  .pick({
    model: true,
    messages: true,
    system: true,
    tools: true,
    tool_choice: true,
    metadata: true,
  })
  .extend({
    thinking: z.object({ type: z.string(), budget_tokens: unsigned }).nullish(),
    output_config: z.object({ effort: optionalText }).nullish(),
  });

function parseRequest<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const { path, message } = parsed.error.issues[0];
    throw new BadRequestException(
      'Invalid request body: ' + (path.length ? path.join('.') + ': ' : '') + message,
    );
  }
  return parsed.data;
}

export function readAnthropicMessagesEnvelope(input: unknown) {
  return parseRequest(envelope, input);
}

export function readAnthropicCountEnvelope(input: unknown) {
  return parseRequest(countEnvelope, input);
}

export function readStructuredAnthropicCountRequest(input: unknown): AnthropicChatRequest {
  const body = parseRequest(structuredCountSchema, applyEffortControls(input));
  return {
    model: body.model,
    messages: body.messages,
    system: body.system ?? undefined,
    tools: body.tools ?? undefined,
    tool_choice: body.tool_choice ?? undefined,
    metadata: body.metadata ?? undefined,
    thinking: body.thinking
      ? { type: body.thinking.type, budget_tokens: body.thinking.budget_tokens ?? undefined }
      : undefined,
    output_config:
      body.output_config?.effort == null ? undefined : { effort: body.output_config.effort },
  };
}

export function estimateSerializedAnthropicCount(input: z.infer<typeof countEnvelope>): number {
  const serialized = JSON.stringify(input);
  let ascii = 0;
  let unicode = 0;
  for (const character of serialized) {
    if (character.charCodeAt(0) <= 127) {
      ascii++;
    } else {
      unicode++;
    }
  }
  return Math.round(ascii / 4) + Math.round(unicode / 2.2);
}

export function readAnthropicMessagesRequest(input: unknown): AnthropicChatRequest {
  const body = parseRequest(bodySchema, applyEffortControls(input));
  const limits = [
    body.max_tokens,
    body.maxTokens,
    body.max_completion_tokens,
    body.maxCompletionTokens,
  ].filter((value) => value !== undefined);
  if (limits.length > 1) {
    throw new BadRequestException('Duplicate max_tokens field');
  }
  const thinking = body.thinking;
  const alias =
    body.thinkingLevel ??
    body.thinking_level ??
    body.reasoning_effort ??
    body.reasoningEffort ??
    body.effort;
  const effort =
    body.output_config?.effort ?? thinking?.effort ?? alias?.toString().trim().toLowerCase();
  return {
    model: body.model,
    messages: body.messages,
    system: body.system ?? undefined,
    max_tokens: limits[0] ?? undefined,
    tools: body.tools ?? undefined,
    tool_choice: body.tool_choice ?? undefined,
    thinking: thinking
      ? {
          type: thinking.type,
          budget_tokens:
            thinking.budget_tokens ??
            thinking.budgetTokens ??
            thinking.max_tokens ??
            thinking.maxTokens ??
            thinking.budget ??
            undefined,
        }
      : undefined,
    output_config: effort == null ? undefined : { effort },
    temperature: body.temperature ?? undefined,
    top_p: body.top_p ?? undefined,
    top_k: body.top_k ?? undefined,
    size: body.size ?? undefined,
    quality: body.quality ?? undefined,
    metadata: body.metadata ?? undefined,
    stream: body.stream,
  };
}
