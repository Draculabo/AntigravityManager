import type { OpenAIChatRequest } from '../common/interfaces/request-interfaces';
import { applyHermesCompactPrompt } from './hermes-compact-prompt';

export { normalizeSystemPrompt } from './system-text-rules';

export const HERMES_PROMPT_HEADER = 'x-antigravity-hermes-prompt';

function isOpenCode(userAgent: string | string[] | undefined): boolean {
  return typeof userAgent === 'string' && /\bopencode\b/iu.test(userAgent);
}

export function openCodeMaxAttempts(userAgent: string | string[] | undefined): number | undefined {
  return isOpenCode(userAgent) ? 2 : undefined;
}

export function openCodeAnthropicBeta(
  userAgent: string | string[] | undefined,
  existing: string | string[] | undefined,
): string | string[] | undefined {
  return isOpenCode(userAgent)
    ? [...(Array.isArray(existing) ? existing : [existing ?? '']), 'context-1m-2025-08-07']
    : existing;
}

interface ChatCompatibilityOptions {
  compactHermesPrompt: boolean;
}

type ChatRequestRule = (
  request: OpenAIChatRequest,
  options: ChatCompatibilityOptions,
) => OpenAIChatRequest;

const chatRequestRules: readonly ChatRequestRule[] = [
  (request, { compactHermesPrompt }) =>
    compactHermesPrompt ? applyHermesCompactPrompt(request) : request,
];

/** Applies Chat compatibility before the request is mapped or sent upstream. */
export function prepareClientChatRequest(
  request: OpenAIChatRequest,
  options: ChatCompatibilityOptions,
): OpenAIChatRequest {
  return chatRequestRules.reduce((current, rule) => rule(current, options), request);
}
