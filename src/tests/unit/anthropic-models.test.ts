import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import * as serverConfig from '@/server/server-config';

import { AnthropicController } from '@/server/gateway/modules/anthropic/anthropic.controller';
afterEach(() => vi.restoreAllMocks());

function createReply() {
  const reply = {
    body: undefined as unknown,
    send: vi.fn((body: unknown) => {
      reply.body = body;
      return reply;
    }),
    status: vi.fn(() => reply),
  };
  return reply;
}

describe('Anthropic model discovery', () => {
  it('publishes the Claude-compatible list shape from the shared model directory', () => {
    const controller = new AnthropicController({} as never, undefined, {
      getAllCollectedModels: () => new Set(['claude-sonnet-4-6-thinking']),
      getAllRawQuotaModels: () => new Set(['claude-sonnet-4-6-thinking']),
    } as never);

    const payload = controller.listClaudeModels();

    expect(payload).toMatchObject({
      has_more: false,
      first_id: payload.data[0]?.id,
      last_id: payload.data.at(-1)?.id,
    });
    expect(payload.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'claude-sonnet-4-6-thinking',
          type: 'model',
          display_name: 'claude-sonnet-4-6-thinking',
        }),
      ]),
    );
  });

  it('returns detailed limits for a built-in model before model discovery has synced', async () => {
    const controller = new AnthropicController({} as never);
    const reply = createReply();
    await controller.retrieveClaudeModel('gemini-3.8-flash-high', reply as never);
    expect(reply.status).toHaveBeenCalledWith(200);
    expect(reply.body).toEqual({
      type: 'model',
      id: 'gemini-3.8-flash-high',
      display_name: 'Gemini 3.8 Flash (High)',
      created_at: '1970-01-01T00:00:00Z',
      context_length: 1_048_576,
      max_context_length: 1_048_576,
      max_input_tokens: 1_048_576,
      input_token_limit: 1_048_576,
      max_model_len: 1_048_576,
      max_tokens: 1_048_576,
      max_completion_tokens: 65_535,
      max_output_tokens: 65_535,
      output_token_limit: 65_535,
    });
  });

  it('returns Anthropic metadata for a known model and a typed 404 for an unknown one', async () => {
    const capabilities = {
      display_name: 'Provider Sonnet',
      max_input_tokens: 200_000,
      max_output_tokens: 64_000,
      supports_images: true,
      supports_thinking: true,
      thinking_budget: 1_024,
      recommended: false,
      supported_mime_types: { 'image/png': true },
    };
    const controller = new AnthropicController({} as never, undefined, {
      getAllCollectedModels: () => new Set(['claude-sonnet-4-6-thinking']),
      getAllRawQuotaModels: () => new Set(['claude-sonnet-4-6-thinking']),
      getModelDetailAvailability: () => 'available',
      getModelDiscoveryCapabilities: () => capabilities,
    } as never);
    const known = createReply();
    const unknown = createReply();

    await controller.retrieveClaudeModel('claude-sonnet-4-6-thinking', known as never);
    await controller.retrieveClaudeModel('missing-model', unknown as never);

    expect(known.status).toHaveBeenCalledWith(200);
    expect(known.body).toMatchObject({
      type: 'model',
      id: 'claude-sonnet-4-6-thinking',
      ...capabilities,
      input_token_limit: 200_000,
      output_token_limit: 64_000,
    });
    expect(unknown.status).toHaveBeenCalledWith(404);
    expect(unknown.body).toMatchObject({
      type: 'error',
      error: { type: 'not_found_error', message: 'model: missing-model' },
    });
  });

  it('returns an explicit empty page and exact-first, unique-folded retrieval', async () => {
    vi.spyOn(serverConfig, 'getServerConfig').mockReturnValue({
      ...DEFAULT_APP_CONFIG.proxy,
      only_raw_quota_models: true,
    });
    const ids = new Set<string>();
    const controller = new AnthropicController({} as never, undefined, {
      getAllRawQuotaModels: () => ids,
      getModelDetailAvailability: () => 'available',
    } as never);
    expect(controller.listClaudeModels()).toEqual({
      data: [],
      first_id: null,
      has_more: false,
      last_id: null,
    });
    ids.add('case-model');
    const folded = createReply();
    await controller.retrieveClaudeModel('CASE-MODEL', folded as never);
    expect(folded.body).toMatchObject({
      type: 'model',
      id: 'case-model',
      display_name: 'case-model',
      created_at: '1970-01-01T00:00:00Z',
    });
    ids.add('CASE-MODEL');
    const exact = createReply();
    await controller.retrieveClaudeModel('CASE-MODEL', exact as never);
    expect(exact.body).toMatchObject({ id: 'CASE-MODEL' });
    const ambiguous = createReply();
    await controller.retrieveClaudeModel('Case-Model', ambiguous as never);
    expect(ambiguous.status).toHaveBeenCalledWith(404);
  });
});
