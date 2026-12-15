import { describe, expect, it } from 'vitest';
import type { GeminiRequest } from '@/server/gateway/common/interfaces/request-interfaces';
import { normalizeGeminiToolCallIds } from '@/server/gateway/modules/gemini/gemini-tool-call-identity';

function createRequest(contents: unknown[]): GeminiRequest {
  return { contents } as unknown as GeminiRequest;
}

describe('native Gemini tool-call IDs', () => {
  it('canonicalizes explicit call and result IDs without validating their associations', () => {
    const request = createRequest([
      {
        role: 'model',
        parts: [
          { functionCall: { id: 'call573077', name: 'read', args: {} } },
          { functionCall: { id: 'call_573077', name: 'write', args: {} } },
        ],
      },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'call999999',
              name: 'unknown',
              response: { result: 'file' },
            },
          },
        ],
      },
    ]);
    const before = structuredClone(request);

    expect(normalizeGeminiToolCallIds(request).contents).toEqual([
      {
        role: 'model',
        parts: [
          { functionCall: { id: 'call_573077', name: 'read', args: {} } },
          { functionCall: { id: 'call_573077', name: 'write', args: {} } },
        ],
      },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'call_999999',
              name: 'unknown',
              response: { result: 'file' },
            },
          },
        ],
      },
    ]);
    expect(request).toEqual(before);
  });

  it('leaves missing IDs absent and returns the original request when no canonicalization is needed', () => {
    const request = createRequest([
      { role: 'model', parts: [{ functionCall: { name: 'read', args: {} } }] },
      {
        role: 'user',
        parts: [{ functionResponse: { name: 'read', response: { result: 'file' } } }],
      },
    ]);

    expect(normalizeGeminiToolCallIds(request)).toBe(request);
    expect(request.contents[0]?.parts[0]?.functionCall).not.toHaveProperty('id');
    expect(request.contents[1]?.parts[0]?.functionResponse).not.toHaveProperty('id');
  });
});
