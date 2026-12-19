import type { GeminiInternalRequest } from '@/modules/proxy-gateway/antigravity/types';
import type { UpstreamSessionRecoveryBudget } from '../../common/upstream-session-recovery';

/** A forced tool and a provider-generated schema tool can be rejected independently. */
export function repairForcedToolConflict(
  body: GeminiInternalRequest,
  message: string,
  budget: UpstreamSessionRecoveryBudget,
): GeminiInternalRequest | undefined {
  const { request } = body;
  const config = request.generationConfig;
  if (!config || !/tool_choice/i.test(message)) {
    return undefined;
  }
  if (
    config.thinkingConfig &&
    !budget.forcedToolThinkingAttempted &&
    /thinking may not be enabled when tool_choice forces tool use/i.test(message)
  ) {
    const { thinkingConfig: _thinking, ...generationConfig } = config;
    budget.forcedToolThinkingAttempted = true;
    return { ...body, request: { ...request, generationConfig } };
  }
  if (
    !config.responseSchema ||
    budget.forcedToolSchemaAttempted ||
    !/not supported for this model/i.test(message)
  ) {
    return undefined;
  }
  const last = request.contents.at(-1);
  if (last?.role !== 'user' || !last.parts.some((part) => typeof part.text === 'string')) {
    return undefined;
  }
  const { responseSchema, responseMimeType: _mime, ...generationConfig } = config;
  const text = 'Return only JSON matching the following schema:\n' + JSON.stringify(responseSchema);
  const contents = request.contents.slice(0, -1);
  contents.push({ ...last, parts: [...last.parts, { text }] });
  budget.forcedToolSchemaAttempted = true;
  return { ...body, request: { ...request, generationConfig, contents } };
}
