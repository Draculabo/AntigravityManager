import { isString } from 'lodash-es';
import { v4 as uuidv4 } from 'uuid';
import type { Observable } from 'rxjs';
import { createLazySseStream } from '../../common/flow-controlled-sse-stream';
import type {
  OpenAIChatResponse,
  OpenAIChatRequest,
} from '../../common/interfaces/request-interfaces';
import { OpenAIResponsesStreamingMapper } from './responses/OpenAIResponsesStreamingMapper';
import { toOpenAIResponsesUsage } from '../../../../modules/proxy-gateway/antigravity/OpenAIUsageMapper';
import { qualifyNamespaceToolName } from '../../../../modules/proxy-gateway/antigravity/ToolNamespace';
import { parseOpenAIFunctionArguments } from './chat/openai-claude-conversion';
import {
  registerSerializedResponsesFrames,
  SerializedResponsesFrames,
} from './responses/serialized-responses-frames';
export function createSyntheticOpenAIStream(
  response: OpenAIChatResponse,
  includeUsage = false,
  usageAvailable = true,
  metaChunk?: string,
  preserveCandidates = false,
): Observable<string> {
  return createLazySseStream(function* () {
    const streamId = response.id || `chatcmpl-${uuidv4()}`;
    const created = response.created || Math.floor(Date.now() / 1000);
    const model = response.model;
    const choices = preserveCandidates ? response.choices : [response.choices[0]];
    const chunkSize = 80;

    if (metaChunk) {
      yield metaChunk;
    }

    const serializeChunk = (choices: object[], usage?: OpenAIChatResponse['usage'] | null) =>
      `data: ${JSON.stringify({
        id: streamId,
        object: 'chat.completion.chunk',
        created,
        model,
        choices,
        usage,
      })}\n\n`;

    for (const choice of choices) {
      const index = preserveCandidates ? (choice?.index ?? 0) : 0;
      const finishReason = choice?.finish_reason ?? 'stop';
      const reasoning = choice?.message.reasoning_content ?? '';
      const content = isString(choice?.message.content) ? choice.message.content : '';
      const deltaUsage = includeUsage ? null : undefined;
      const finishUsage = preserveCandidates ? deltaUsage : includeUsage ? null : response.usage;

      for (let offset = 0; offset < reasoning.length; offset += chunkSize) {
        const delta = {
          role: 'assistant',
          content: null,
          reasoning_content: reasoning.slice(offset, offset + chunkSize),
        };
        yield serializeChunk([{ index, delta, finish_reason: null }], deltaUsage);
      }
      for (const [toolIndex, toolCall] of (choice?.message.tool_calls ?? []).entries()) {
        const delta = { role: 'assistant', tool_calls: [{ index: toolIndex, ...toolCall }] };
        yield serializeChunk([{ index, delta, finish_reason: null }], deltaUsage);
      }
      if (!content) {
        yield serializeChunk([{ index, delta: {}, finish_reason: finishReason }], finishUsage);
      }
      for (let offset = 0; offset < content.length; offset += chunkSize) {
        const isLast = offset + chunkSize >= content.length;
        const delta = { content: content.slice(offset, offset + chunkSize) };
        const usage =
          isLast || preserveCandidates || includeUsage
            ? isLast
              ? finishUsage
              : deltaUsage
            : { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
        yield serializeChunk(
          [{ index, delta, finish_reason: isLast ? finishReason : null }],
          usage,
        );
      }
    }

    if (includeUsage && usageAvailable) {
      yield serializeChunk([], response.usage);
    }
    yield 'data: [DONE]\n\n';
  });
}

export function createSyntheticResponsesStream(
  response: OpenAIChatResponse,
  signatureSessionKey?: string,
  signatureMessageCount?: number,
  responseId?: string,
  clientTools?: OpenAIChatRequest['tools'],
): Observable<string> {
  const frames = new SerializedResponsesFrames();
  const stream = createLazySseStream(function* () {
    try {
      const mapper = new OpenAIResponsesStreamingMapper({
        onSerializedFrame: frames.capture,
        clientTools,
        model: response.model,
        responseId: responseId ?? `resp_${uuidv4()}`,
        signatureMessageCount,
        signatureSessionKey,
      });
      const choice = response.choices?.[0];
      const reasoningContent = choice?.message?.reasoning_content;
      const content =
        choice?.message && isString(choice.message.content) ? choice.message.content : undefined;

      yield mapper.createResponseCreatedEvent();
      yield mapper.createResponseInProgressEvent();
      mapper.setUsage(toOpenAIResponsesUsage(response.usage));
      if (reasoningContent) {
        for (const event of mapper.processPart({ text: reasoningContent, reasoning: true })) {
          yield event;
        }
      }
      if (content) {
        for (const event of mapper.processPart({ text: content })) {
          yield event;
        }
      }

      for (const toolCall of choice?.message?.tool_calls ?? []) {
        const custom = toolCall.type === 'custom' ? toolCall.custom : undefined;
        const functionName =
          custom?.name ??
          toolCall.function?.name ??
          (toolCall.operation || toolCall.type === 'apply_patch_call' ? 'apply_patch' : null);
        if (!functionName) {
          continue;
        }
        for (const event of mapper.processPart({
          toolCall: {
            arguments:
              (custom ? { input: custom.input } : toolCall.operation) ??
              parseOpenAIFunctionArguments(toolCall.function?.arguments ?? '{}'),
            id: toolCall.call_id || toolCall.id,
            name: qualifyNamespaceToolName(toolCall.namespace ?? '', functionName),
          },
        })) {
          yield event;
        }
      }

      for (const event of mapper.complete(choice?.finish_reason)) {
        yield event;
      }
    } finally {
      frames.clear();
    }
  });
  return registerSerializedResponsesFrames(stream, frames);
}
