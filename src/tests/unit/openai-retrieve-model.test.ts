import { beforeEach, describe, expect, it, vi } from 'vitest';

import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { setServerConfig } from '@/server/server-config';

/**
 * `GET /v1/models/{id}`. An OpenAI SDK calls it through `client.models.retrieve()`, and a
 * client that has just read `GET /v1/models` expects the same entry back for anything in that
 * list.
 */

function createReply() {
  const reply: Record<string, unknown> & { body?: unknown } = {};
  reply.status = vi.fn(() => reply);
  reply.send = vi.fn((payload: unknown) => {
    reply.body = payload;
    return reply;
  });
  return reply;
}

function createController(models: string[]) {
  const accountLeaseService = {
    getAllCollectedModels: vi.fn(() => models),
    getAllRawQuotaModels: vi.fn(() => models),
    getModelDetailAvailability: vi.fn(() => 'available'),
  };
  return new OpenAIOperations({} as never, accountLeaseService as never);
}

describe('OpenAI retrieve model', () => {
  beforeEach(() => {
    setServerConfig({ ...DEFAULT_APP_CONFIG.proxy });
  });

  it('answers with the same entry the model list carries', () => {
    const controller = createController(['gemini-3-flash']);
    const listReply = createReply();
    controller.listModels(listReply as never);
    const listed = (listReply.body as { data: Array<{ id: string }> }).data.find(
      (entry) => entry.id === 'gemini-3-flash',
    );

    const reply = createReply();
    controller.retrieveModel('gemini-3-flash', reply as never);

    expect(reply.status).toHaveBeenCalledWith(200);
    expect(reply.body).toEqual(listed);
    expect(reply.body).toEqual({
      id: 'gemini-3-flash',
      object: 'model',
      created: 1770652800,
      owned_by: 'antigravity',
      context_length: 1_048_576,
      max_context_length: 1_048_576,
      max_input_tokens: 1_048_576,
      input_token_limit: 1_048_576,
      max_model_len: 1_048_576,
      max_tokens: 1_048_576,
      max_completion_tokens: 65_536,
      max_output_tokens: 65_536,
      output_token_limit: 65_536,
    });
  });

  it('publishes the routed target limits for a user alias', () => {
    setServerConfig({
      ...DEFAULT_APP_CONFIG.proxy,
      model_aliases: [{ alias: 'my-fast', target: 'claude-sonnet-4-6', enabled: true }],
    });
    const controller = createController(['gemini-3-flash']);

    const reply = createReply();
    controller.retrieveModel('my-fast', reply as never);

    expect(reply.status).toHaveBeenCalledWith(200);
    expect(reply.body).toEqual({
      id: 'my-fast',
      object: 'model',
      created: 1770652800,
      owned_by: 'antigravity',
      context_length: 200_000,
      max_context_length: 200_000,
      max_input_tokens: 200_000,
      input_token_limit: 200_000,
      max_model_len: 200_000,
      max_tokens: 200_000,
      max_completion_tokens: 64_000,
      max_output_tokens: 64_000,
      output_token_limit: 64_000,
    });
  });

  it('answers a model it does not serve with model_not_found, not the framework 404', () => {
    const controller = createController(['gemini-3-flash']);
    const reply = createReply();

    controller.retrieveModel('gpt-4o', reply as never);

    expect(reply.status).toHaveBeenCalledWith(404);
    expect(reply.body).toEqual({
      error: {
        code: 'model_not_found',
        message: "The model 'gpt-4o' does not exist or you do not have access to it.",
        param: 'model',
        type: 'invalid_request_error',
      },
    });
  });

  it('substitutes no near match for an id it does not serve', () => {
    const controller = createController(['gemini-3-flash']);
    const reply = createReply();

    controller.retrieveModel('gemini-3-flash-preview', reply as never);

    expect(reply.status).toHaveBeenCalledWith(404);
    expect(JSON.stringify(reply.body)).not.toContain('"id"');
  });
});
