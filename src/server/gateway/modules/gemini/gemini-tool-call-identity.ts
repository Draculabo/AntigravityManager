import { normalizeAntigravityToolCallId } from '@/modules/proxy-gateway/antigravity/tool-call-id';
import type {
  GeminiContent,
  GeminiPart,
  GeminiRequest,
} from '../../common/interfaces/request-interfaces';

/** Canonicalize explicit IDs while leaving missing IDs and tool associations untouched. */
export function normalizeGeminiToolCallIds(request: GeminiRequest): GeminiRequest {
  let changed = false;
  const contents = request.contents.map((content): GeminiContent => {
    let contentChanged = false;
    const parts = content.parts.map((part): GeminiPart => {
      let normalizedPart = part;
      if (typeof part.functionCall?.id === 'string') {
        const id = normalizeAntigravityToolCallId(part.functionCall.id);
        if (id !== part.functionCall.id) {
          normalizedPart = { ...normalizedPart, functionCall: { ...part.functionCall, id } };
          contentChanged = true;
        }
      }
      if (typeof part.functionResponse?.id === 'string') {
        const id = normalizeAntigravityToolCallId(part.functionResponse.id);
        if (id !== part.functionResponse.id) {
          normalizedPart = {
            ...normalizedPart,
            functionResponse: { ...part.functionResponse, id },
          };
          contentChanged = true;
        }
      }
      return normalizedPart;
    });
    changed ||= contentChanged;
    return contentChanged ? { ...content, parts } : content;
  });

  return changed ? { ...request, contents } : request;
}
