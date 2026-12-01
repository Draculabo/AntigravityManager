import { isNil, isString } from 'lodash-es';
import { v4 as uuidv4 } from 'uuid';
import {
  decodeAntigravityGenerationResult,
  type AntigravityGenerationResult,
  type AntigravityResponseDecodeOptions,
} from '@/modules/proxy-gateway/antigravity/AntigravityResponseDecoder';
import {
  isDeclaredOpenAICustomTool,
  readCustomToolInput,
} from '@/modules/proxy-gateway/antigravity/CustomToolCall';
import { toOpenAIUsage } from '@/modules/proxy-gateway/antigravity/OpenAIUsageMapper';
import { readGeminiCandidateIndex } from '@/modules/proxy-gateway/antigravity/gemini-response-shape';
import { splitNamespaceToolName } from '@/modules/proxy-gateway/antigravity/ToolNamespace';
import type {
  OpenAIChatRequest,
  OpenAIChatResponse,
  OpenAIToolCall,
  GeminiResponse,
} from '@/server/gateway/common/interfaces/request-interfaces';

const finishReasons = {
  completed: 'stop',
  output_limit: 'length',
  tool_call: 'tool_calls',
  blocked: 'content_filter',
} satisfies Record<AntigravityGenerationResult['finishReason'], string>;

function normalizeToolCallArguments(input: unknown): string {
  if (isString(input)) {
    return input;
  }
  if (isNil(input)) {
    return '{}';
  }
  try {
    return JSON.stringify(input);
  } catch {
    return '{}';
  }
}

export function toOpenAIChatResponse(
  result: AntigravityGenerationResult,
  model: string,
  clientTools?: OpenAIChatRequest['tools'],
): OpenAIChatResponse {
  return {
    id: `chatcmpl-${uuidv4()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [toChatChoice(result, 0, clientTools)],
    usage: toOpenAIUsage(result.usage),
  };
}

export function decodeOpenAIChatResponse(
  response: GeminiResponse,
  options: AntigravityResponseDecodeOptions,
  model: string,
  clientTools: OpenAIChatRequest['tools'],
  candidates: 'first' | 'primary' | 'all',
  mergeReasoningIntoText = false,
): OpenAIChatResponse {
  const indexedPrimary =
    candidates === 'primary'
      ? response.candidates?.find(
          (candidate, index) => readGeminiCandidateIndex(candidate.index, index) === 0,
        )
      : undefined;
  const primary = decodeAntigravityGenerationResult(
    indexedPrimary ? { ...response, candidates: [indexedPrimary] } : response,
    options,
  );
  const projected = toOpenAIChatResponse(primary, model, clientTools);
  if (candidates !== 'all' || !response.candidates?.length) {
    return projected;
  }

  projected.choices = response.candidates.map((candidate, index) => {
    const choice = toChatChoice(
      index === 0
        ? primary
        : decodeAntigravityGenerationResult(
            { ...response, candidates: [candidate] },
            { ...options, toolCallIdentity: undefined, signatureSessionKey: undefined },
          ),
      readGeminiCandidateIndex(candidate.index, index),
      clientTools,
    );
    const { content, reasoning_content: reasoning } = choice.message;
    if (mergeReasoningIntoText && reasoning) {
      choice.message.content = `${reasoning}\n\n${typeof content === 'string' ? content : ''}`;
    }
    return choice;
  });
  return projected;
}

function toChatChoice(
  result: AntigravityGenerationResult,
  index: number,
  clientTools: OpenAIChatRequest['tools'],
): OpenAIChatResponse['choices'][number] {
  const textContent = result.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text || '')
    .join('');
  const reasoningContent = result.content
    .filter((block) => block.type === 'thinking')
    .map((block) => block.thinking || '')
    .join('');
  const toolCalls = result.content
    .filter((block) => block.type === 'tool_use')
    .map((block, index): OpenAIToolCall => {
      const { name, namespace } = splitNamespaceToolName(block.name || 'unknown_tool', clientTools);
      const identity = { id: block.id || `tool-call-${index}`, namespace };
      return isDeclaredOpenAICustomTool(block.name, clientTools)
        ? {
            ...identity,
            type: 'custom',
            custom: { name, input: readCustomToolInput(block.input) },
          }
        : {
            ...identity,
            type: 'function',
            function: { name, arguments: normalizeToolCallArguments(block.input) },
          };
    });

  return {
    index,
    message: {
      role: 'assistant',
      content: textContent || null,
      tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
      reasoning_content: reasoningContent || undefined,
      refusal: result.refusal,
    },
    finish_reason: finishReasons[result.finishReason],
  };
}
