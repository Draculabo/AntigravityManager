import type { GeminiContent } from '../../../../modules/proxy-gateway/antigravity/types';
import type { GeminiRequest } from '../../common/interfaces/request-interfaces';

/** A `countTokens` body the native contract cannot read, answered as `INVALID_ARGUMENT`. */
export class InvalidCountTokensRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCountTokensRequestError';
  }
}

export interface ResolvedCountTokensRequest {
  contents: GeminiContent[];
  request: GeminiRequest;
}

/**
 * Reads a native `countTokens` body.
 *
 * Keep the full request from either wrapper so local estimates include system instructions,
 * tool declarations and tool configuration beyond the upstream contents-only count.
 */
export function resolveCountTokensRequest(body: unknown): ResolvedCountTokensRequest | null {
  if (typeof body !== 'object' || body === null) {
    return null;
  }

  const generateContentRequest =
    'generateContentRequest' in body ? body.generateContentRequest : undefined;
  const wrappedRequest = 'request' in body ? body.request : undefined;
  for (const candidate of [body, generateContentRequest, wrappedRequest]) {
    if (
      typeof candidate === 'object' &&
      candidate !== null &&
      'contents' in candidate &&
      Array.isArray(candidate.contents)
    ) {
      const request = candidate as GeminiRequest;
      return { contents: request.contents, request };
    }
  }

  return null;
}
