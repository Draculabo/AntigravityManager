// @vitest-environment node
import { ForbiddenException, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import {
  assertGatewayUserTokenModel,
  assertGatewayUserTokenTarget,
  runWithGatewayUserTokenRequest,
} from '@/server/gateway/guards/gateway-user-token-policy';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';
import { AnthropicController } from '@/server/gateway/modules/anthropic/anthropic.controller';
import { AnthropicService } from '@/server/gateway/modules/anthropic/anthropic.service';
import { FilesService } from '@/server/gateway/modules/files/files.service';
import { GeminiController } from '@/server/gateway/modules/gemini/gemini.controller';
import { GeminiService } from '@/server/gateway/modules/gemini/gemini.service';
import { OpenAIChatController } from '@/server/gateway/modules/openai/openai-chat.controller';
import { OpenAIModelsController } from '@/server/gateway/modules/openai/openai-models.controller';
import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import { OpenAIService } from '@/server/gateway/modules/openai/openai.service';
import { OpenAIResponsesController } from '@/server/gateway/modules/openai/responses/openai-responses.controller';
import { OpenAIResponsesSessionStore } from '@/server/gateway/modules/openai/responses/openai-responses-session.store';
import { getServerConfig, setServerConfig } from '@/server/server-config';

vi.mock('@/modules/proxy-gateway/opencode-sync/opencode-credentials', () => ({
  openCodeCredentialService: { matches: () => false },
}));

const mainKey = 'fixture-model-policy-main-key';
const allowedModel = 'team-fast';
const otherModel = 'private-fast';
const routedModel = 'gemini-3.7-flash';
it('applies explicit target denials on every attempt while permitting the public alias', () => {
  runWithGatewayUserTokenRequest(
    {
      policy: {
        id: '7d611c34-d8a0-432b-b8f2-714f5449f705',
        credentialGeneration: 1,
        name: 'Model policy fixture',
        description: '',
        enabled: true,
        expiresAt: null,
        models: [allowedModel],
        modelRules: { allow: ['team-*'], deny: ['private-*'] },
        allowedCidrs: [],
        requestsPerMinute: null,
        tokenBudget: null,
      },
      pendingAttempts: 0,
    },
    () => {
      expect(() => assertGatewayUserTokenModel(allowedModel)).not.toThrow();
      expect(() => assertGatewayUserTokenTarget(routedModel)).not.toThrow();
      for (const target of [otherModel, 'models/private-alternate']) {
        expect(() => assertGatewayUserTokenTarget(target)).toThrow(ForbiddenException);
      }
      expect(() => assertGatewayUserTokenModel(routedModel)).toThrow(ForbiddenException);
    },
  );
});

const legacyHeaders = { authorization: `Bearer ${mainKey}` };
const limitedHeaders = { ...legacyHeaders, 'x-test-model-scope': 'limited' };
const allModelsHeaders = { ...legacyHeaders, 'x-test-model-scope': 'all' };
const reply = {
  id: 'chatcmpl_model_scope',
  object: 'chat.completion',
  created: 1700000000,
  model: routedModel,
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Hello' } }],
  usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 },
};
const chat = vi.fn(async () => reply);
const count = vi.fn();
const generate = vi.fn();
const readFile = vi.fn();
const getModelDetailAvailability = vi.fn<AccountLeaseService['getModelDetailAvailability']>(
  () => 'available',
);

@Module({
  controllers: [
    OpenAIModelsController,
    OpenAIChatController,
    OpenAIResponsesController,
    AnthropicController,
    GeminiController,
  ],
  providers: [
    OpenAIOperations,
    { provide: OpenAIService, useValue: { handleChatCompletions: chat } },
    { provide: AnthropicService, useValue: { handleAnthropicCountTokensWithSource: count } },
    { provide: GeminiService, useValue: { handleGeminiStreamGenerateContent: generate } },
    { provide: FilesService, useValue: { content: readFile } },
    {
      provide: AccountLeaseService,
      useValue: { getAllCollectedModels: () => new Set([routedModel]), getModelDetailAvailability },
    },
  ],
})
class ModelPolicyTestModule {}

describe('gateway user token model policy at protocol controllers', () => {
  let app: NestFastifyApplication | undefined;
  const previous = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;

  beforeEach(async () => {
    vi.clearAllMocks();
    getModelDetailAvailability.mockReturnValue('available');
    setServerConfig({
      ...DEFAULT_APP_CONFIG.proxy,
      api_key: mainKey,
      model_aliases: [allowedModel, otherModel].map((alias) => ({
        alias,
        target: routedModel,
        enabled: true,
      })),
    });

    const adapter = new FastifyAdapter();
    adapter.getInstance().addHook('preHandler', (request, _reply, done) => {
      const scope = request.headers['x-test-model-scope'];
      if (scope === undefined) {
        done();
        return;
      }
      runWithGatewayUserTokenRequest(
        {
          policy: {
            id: '7d611c34-d8a0-432b-b8f2-714f5449f705',
            credentialGeneration: 1,
            name: 'Model policy fixture',
            description: '',
            enabled: true,
            expiresAt: null,
            models: scope === 'all' || scope === 'pattern' ? null : [allowedModel],
            ...(scope === 'pattern'
              ? { modelRules: { allow: ['*-fast'], deny: ['private-*'] } }
              : {}),
            allowedCidrs: [],
            requestsPerMinute: null,
            tokenBudget: null,
          },
          pendingAttempts: 0,
        },
        done,
      );
    });
    app = await NestFactory.create<NestFastifyApplication>(ModelPolicyTestModule, adapter, {
      logger: false,
    });
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    OpenAIResponsesSessionStore.clear();
    setServerConfig(previous);
  });

  function gateway() {
    if (!app) {
      throw new Error('Test gateway was not initialized');
    }
    return app;
  }

  it.each(['/v1/models', '/v1/models/claude', '/v1beta/models'])(
    'lists and retrieves only authorized model IDs on %s',
    async (path) => {
      const list = await gateway().inject({ url: path, headers: limitedHeaders });
      const legacy = await gateway().inject({ url: path, headers: legacyHeaders });
      const visible = await gateway().inject({
        url: `${path}/${allowedModel}`,
        headers: limitedHeaders,
      });
      const hidden = await gateway().inject({
        url: `${path}/${otherModel}`,
        headers: limitedHeaders,
      });
      expect(list.statusCode).toBe(200);
      expect(list.json()).toEqual(
        path === '/v1beta/models'
          ? { models: [expect.objectContaining({ name: `models/${allowedModel}` })] }
          : expect.objectContaining({ data: [expect.objectContaining({ id: allowedModel })] }),
      );
      expect(legacy.body).toContain(otherModel);
      expect(visible.statusCode).toBe(200);
      expect(visible.body).toContain(allowedModel);
      expect(hidden.statusCode).toBe(404);
    },
  );

  it('returns the same scoped catalog through the Responses model listing', async () => {
    const [directory, alias, unrestricted] = await Promise.all([
      gateway().inject({ url: '/v1/models', headers: limitedHeaders }),
      gateway().inject({ url: '/v1/responses/models', headers: limitedHeaders }),
      gateway().inject({ url: '/v1/responses/models', headers: legacyHeaders }),
    ]);

    expect({ status: alias.statusCode, body: alias.json() }).toEqual({
      status: 200,
      body: directory.json(),
    });
    expect(alias.json()).toMatchObject({ data: [expect.objectContaining({ id: allowedModel })] });
    expect(unrestricted.statusCode).toBe(200);
    expect(unrestricted.body).toContain(otherModel);
  });

  it.each(['/v1/model', '/v1/models'])(
    'checks the resolved target after the %s permission check',
    async (path) => {
      getModelDetailAvailability.mockReturnValue('quota-exhausted');
      const visible = await gateway().inject({
        url: `${path}/${allowedModel}`,
        headers: limitedHeaders,
      });
      const hidden = await gateway().inject({
        url: `${path}/${otherModel}`,
        headers: limitedHeaders,
      });
      expect(visible.statusCode).toBe(502);
      expect(visible.json().error.code).toBe('no_quota_accounts');
      expect(hidden.statusCode).toBe(404);
      expect(hidden.json().error.code).toBe('model_not_found');
      expect(getModelDetailAvailability).toHaveBeenCalledExactlyOnceWith(routedModel, true);
    },
  );

  it('uses the same wildcard scope for discovery and calls with deny taking precedence', async () => {
    const headers = { ...legacyHeaders, 'x-test-model-scope': 'pattern' };
    const list = await gateway().inject({ url: '/v1/models', headers });
    expect(list.json()).toMatchObject({ data: [expect.objectContaining({ id: allowedModel })] });
    const send = (model: string) =>
      gateway().inject({
        method: 'POST',
        url: '/v1/chat/completions',
        headers,
        payload: { model, messages: [{ role: 'user', content: 'hello' }] },
      });
    expect((await send(allowedModel)).statusCode).toBe(200);
    expect((await send(otherModel)).statusCode).toBe(403);
    expect((await send(routedModel)).statusCode).toBe(403);
  });

  it('authorizes the public alias and blocks denied OpenAI, Claude and Gemini calls', async () => {
    const messages = [{ role: 'user', content: 'Hello' }];
    const allowed = await gateway().inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: limitedHeaders,
      payload: { model: allowedModel, messages },
    });
    const restricted = await Promise.all([
      gateway().inject({
        method: 'POST',
        url: '/v1/chat/completions',
        headers: limitedHeaders,
        payload: { model: routedModel, messages },
      }),
      gateway().inject({
        method: 'POST',
        url: '/v1/messages/count_tokens',
        headers: limitedHeaders,
        payload: { model: otherModel, messages },
      }),
      gateway().inject({
        method: 'POST',
        url: `/v1beta/models/${otherModel}:streamGenerateContent`,
        headers: limitedHeaders,
        payload: { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] },
      }),
      gateway().inject({
        method: 'POST',
        url: `/v1beta/models/${otherModel}`,
        headers: limitedHeaders,
        payload: { request: { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] } },
      }),
      gateway().inject({
        method: 'POST',
        url: '/v1/messages/count_tokens',
        headers: limitedHeaders,
        payload: { messages: 'missing model' },
      }),
    ]);

    expect(allowed.statusCode).toBe(200);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(chat).toHaveBeenCalledWith(
      expect.objectContaining({ model: allowedModel }),
      'chat-completions',
      expect.anything(),
      undefined,
      undefined,
      expect.anything(),
    );
    expect(restricted.map((result) => result.statusCode)).toEqual([403, 403, 403, 403, 403]);
    expect(restricted[2]?.json()).toMatchObject({ error: { status: 'PERMISSION_DENIED' } });
    expect(count).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('requires a model on new Responses requests and checks the saved model on continuations', async () => {
    const initial = await gateway().inject({
      method: 'POST',
      url: '/v1/responses',
      headers: allModelsHeaders,
      payload: { model: otherModel, input: 'Hello' },
    });
    expect(initial.statusCode).toBe(200);
    const previousId = initial.json<{ id: string }>().id;
    const fresh = await gateway().inject({
      method: 'POST',
      url: '/v1/responses',
      headers: limitedHeaders,
      payload: { input: 'Missing model' },
    });
    const resumed = await gateway().inject({
      method: 'POST',
      url: '/v1/responses',
      headers: limitedHeaders,
      payload: { input: 'Continuation', previous_response_id: previousId },
    });
    expect(fresh.statusCode).toBe(400);
    expect(fresh.body).toBe('Invalid request: missing field `model`');
    expect(resumed.statusCode).toBe(403);
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it('continues a stored Responses alias independently of the upstream model name', async () => {
    const initial = await gateway().inject({
      method: 'POST',
      url: '/v1/responses',
      headers: limitedHeaders,
      payload: { model: allowedModel, input: 'Hello' },
    });
    expect(initial.statusCode).toBe(200);
    const resumed = await gateway().inject({
      method: 'POST',
      url: '/v1/responses',
      headers: limitedHeaders,
      payload: { input: 'Continuation', previous_response_id: initial.json<{ id: string }>().id },
    });

    expect(resumed.statusCode).toBe(200);
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat).toHaveBeenLastCalledWith(
      expect.objectContaining({ model: allowedModel }),
      'responses',
      expect.anything(),
      expect.anything(),
      undefined,
      expect.anything(),
    );
  });

  it('does not look up local file IDs supplied by a scoped key', async () => {
    const result = await gateway().inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: limitedHeaders,
      payload: {
        model: allowedModel,
        messages: [
          { role: 'user', content: [{ type: 'file', file: { file_id: '0'.repeat(32) } }] },
        ],
      },
    });
    expect(result.statusCode).toBe(404);
    expect(readFile).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
  });
});
