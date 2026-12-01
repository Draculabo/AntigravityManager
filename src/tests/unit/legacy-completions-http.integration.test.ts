// @vitest-environment node

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import { ProxyGuard } from '@/server/gateway/guards/proxy.guard';
import { OpenAIChatController } from '@/server/gateway/modules/openai/openai-chat.controller';
import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import {
  createAccount,
  createGateway,
  createLease,
  createUpstream,
  geminiStreamFrame,
} from './proxy-real-path.harness';

vi.mock('@/server/gateway/common/utils/request-user-agent', async (original) => ({
  ...(await original<object>()),
  resolveRequestUserAgent: async () => 'legacy-completions-test/1.0',
}));

const previousConfig = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
const apps: NestFastifyApplication[] = [];
const model = 'gemini-3-flash';
const headers = { authorization: 'Bearer synthetic-completions-key' };
const candidate = (index: number, text: string) => ({
  index,
  content: { role: 'model', parts: [{ text }] },
  finishReason: 'STOP',
});
const usageMetadata = { promptTokenCount: 4, candidatesTokenCount: 2, totalTokenCount: 6 };
const upstreamReply = { candidates: [candidate(0, 'Hello!'), candidate(1, 'Hi!')], usageMetadata };

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  setServerConfig(previousConfig);
});

async function connect(input: Parameters<typeof createUpstream>[0]) {
  const upstream = createUpstream(input);
  const lease = createLease([createAccount('completions-account')]);
  const gateway = createGateway(upstream, lease);
  @Module({
    controllers: [OpenAIChatController],
    providers: [
      ProxyGuard,
      { provide: OpenAIOperations, useValue: new OpenAIOperations(gateway.openAIService) },
    ],
  })
  class LegacyCompletionsModule {}
  setServerConfig({ ...DEFAULT_APP_CONFIG.proxy, api_key: 'synthetic-completions-key' });
  const app = await NestFactory.create<NestFastifyApplication>(
    LegacyCompletionsModule,
    new FastifyAdapter(),
    { logger: false },
  );
  apps.push(app);
  await app.init();
  const post = (payload: object, url = '/v1/completions') =>
    app.inject({ method: 'POST', url, headers, payload });
  return { upstream, post, lease };
}

describe('Chat Completions generation controls', () => {
  const url = '/v1/chat/completions';
  const messages = [{ role: 'user', content: 'Say hello.' }];

  it('forwards generation controls and returns all candidate messages', async () => {
    const { post, upstream } = await connect({ generate: upstreamReply });
    const response = await post({ model, messages, n: 2, stop: ['END'], maxOutputTokens: 32 }, url);
    expect(response.statusCode, response.body).toBe(200);
    expect(upstream.calls[0]?.body.request.generationConfig).toMatchObject({
      candidateCount: 2,
      stopSequences: ['END'],
      maxOutputTokens: 32,
    });
    expect(response.json()).toMatchObject({
      object: 'chat.completion',
      choices: [
        { index: 0, message: { content: 'Hello!' }, finish_reason: 'stop' },
        { index: 1, message: { content: 'Hi!' }, finish_reason: 'stop' },
      ],
    });
  });

  it('keeps interleaved streaming candidates open and sends usage once at the end', async () => {
    const { post } = await connect({
      streamFrames: [
        geminiStreamFrame({ candidates: [candidate(1, 'Hi!')] }),
        geminiStreamFrame({ candidates: [candidate(0, 'Hello!')] }),
        geminiStreamFrame({ usageMetadata }),
      ],
    });
    const response = await post(
      { model, messages, n: 2, stream: true, stream_options: { include_usage: true } },
      url,
    );
    expect(response.statusCode, response.body).toBe(200);
    const data = response.body.split('\n').filter((line) => line.startsWith('data: '));
    expect(data.at(-1)).toBe('data: [DONE]');
    const events = data.slice(0, -1).map((line) => JSON.parse(line.slice(6)));
    expect(events).toMatchObject([
      { choices: [{ index: 1, delta: { content: 'Hi!' }, finish_reason: null }], usage: null },
      { choices: [{ index: 1, finish_reason: 'stop' }], usage: null },
      { choices: [{ index: 0, delta: { content: 'Hello!' }, finish_reason: null }], usage: null },
      { choices: [{ index: 0, finish_reason: 'stop' }], usage: null },
      { choices: [], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } },
    ]);
  });

  it('rejects incompatible output aliases before generation', async () => {
    const { post, upstream } = await connect({ generate: upstreamReply });
    const response = await post({ model, messages, max_tokens: 64, maxOutputTokens: 32 }, url);
    expect(response.statusCode).toBe(400);
    expect(upstream.calls).toEqual([]);
  });

  it.each(['reasoning_effort', 'reasoningEffort', 'thinkingLevel', 'thinking_level'])(
    'routes %s through the same model effort selection',
    async (field) => {
      const { post, lease } = await connect({ generate: upstreamReply });
      const response = await post({ model: 'gemini-3.8-flash', messages, [field]: 'low' }, url);
      expect(response.statusCode, response.body).toBe(200);
      expect(lease.resolveDynamicModelForAccount).toHaveBeenCalledWith(
        'completions-account',
        'gemini-3.8-flash',
        'low',
        false,
      );
    },
  );

  it('accepts string stops and equivalent output limit aliases through aggregation', async () => {
    const { post, upstream } = await connect({
      generate: { candidates: [] },
      streamFrames: [
        geminiStreamFrame({ candidates: [candidate(1, 'Hi!')] }),
        geminiStreamFrame({ candidates: [candidate(0, 'Hello!')], usageMetadata }),
      ],
    });
    const response = await post(
      { model, messages, n: 2, stop: 'END', max_tokens: 32, maxOutputTokens: 32 },
      url,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(upstream.calls.map(({ kind }) => kind)).toEqual(['generate', 'stream']);
    for (const call of upstream.calls) {
      expect(call.body.request.generationConfig).toMatchObject({
        candidateCount: 2,
        stopSequences: ['END'],
        maxOutputTokens: 32,
      });
    }
    expect(response.json().choices).toMatchObject([
      { index: 0, message: { content: 'Hello!' } },
      { index: 1, message: { content: 'Hi!' } },
    ]);
  });

  it('omits stops for the Claude Opus 4.6 thinking variant', async () => {
    const { post, upstream } = await connect({ generate: upstreamReply });
    const response = await post(
      { model: 'claude-opus-4-6-thinking', messages, stop: ['END'] },
      url,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(upstream.calls[0]?.body.request.generationConfig).not.toHaveProperty('stopSequences');
  });

  it('preserves all choices when the streaming connection falls back to JSON', async () => {
    const { post, upstream } = await connect({
      streamError: new Error('stream unavailable'),
      generate: upstreamReply,
    });
    const response = await post({ model, messages, n: 2, stream: true }, url);
    expect(response.statusCode, response.body).toBe(200);
    expect(upstream.calls.map(({ kind }) => kind)).toEqual(['stream', 'generate']);
    const data = response.body.split('\n').filter((line) => line.startsWith('data: '));
    expect(data.at(-1)).toBe('data: [DONE]');
    expect(data.slice(0, -1).map((line) => JSON.parse(line.slice(6)))).toMatchObject([
      { choices: [{ index: 0, delta: { content: 'Hello!' }, finish_reason: 'stop' }] },
      { choices: [{ index: 1, delta: { content: 'Hi!' }, finish_reason: 'stop' }] },
    ]);
  });
});

describe('Legacy Completions HTTP contract', () => {
  it('forwards legacy controls and returns every candidate for one generation', async () => {
    const { post, upstream } = await connect({ generate: upstreamReply });
    const response = await post({
      model,
      prompt: ['Say', 'hello.'],
      n: 2,
      stop: 'END',
      seed: 42,
      maxCompletionTokens: 64,
      temperature: 0.2,
      top_p: 0.8,
      presence_penalty: 0.2,
      frequency_penalty: -0.5,
    });
    expect(response.statusCode).toBe(200);
    expect(upstream.calls).toHaveLength(1);
    expect(upstream.calls[0]?.body.request).toMatchObject({
      contents: expect.arrayContaining([
        expect.objectContaining({ role: 'user', parts: [{ text: 'Say\nhello.' }] }),
      ]),
      generationConfig: {
        candidateCount: 2,
        stopSequences: ['END'],
        seed: 42,
        maxOutputTokens: 64,
        temperature: 0.2,
        topP: 0.8,
        presencePenalty: 0.2,
        frequencyPenalty: -0.5,
      },
    });
    expect(response.json()).toMatchObject({
      object: 'text_completion',
      model,
      choices: [
        { index: 0, text: 'Hello!', logprobs: null, finish_reason: 'stop' },
        { index: 1, text: 'Hi!', logprobs: null, finish_reason: 'stop' },
      ],
      usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
    });
  });

  it('rejects a missing model before contacting the upstream', async () => {
    const { post, upstream } = await connect({ generate: upstreamReply });
    const response = await post({ prompt: 'Say hello.' });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { type: 'invalid_request_error' } });
    expect(upstream.calls).toEqual([]);
  });

  it('rejects conflicting token limit aliases before contacting the upstream', async () => {
    const { post, upstream } = await connect({ generate: upstreamReply });
    const response = await post({ model, prompt: 'Hi', max_tokens: 32, max_output_tokens: 64 });
    expect(response.statusCode).toBe(400);
    expect(upstream.calls).toEqual([]);
  });

  it('keeps candidates separate when a non-streaming request requires aggregation', async () => {
    const { post, upstream } = await connect({
      generate: { candidates: [] },
      streamFrames: [
        geminiStreamFrame({
          candidates: [
            { index: 0, content: { parts: [{ text: 'Notes', thought: true }] } },
            { index: 1, content: { parts: [{ text: 'Hi!' }] } },
          ],
        }),
        geminiStreamFrame({
          candidates: [{ index: 1, finishReason: 'STOP' }, candidate(0, 'Hello!')],
          usageMetadata,
        }),
      ],
    });
    const response = await post({ model, prompt: 'Say hello.', n: 2 });
    expect(response.statusCode, response.body).toBe(200);
    expect(upstream.calls.map(({ kind }) => kind)).toEqual(['generate', 'stream']);
    expect(response.json().choices).toEqual([
      { index: 0, text: 'Notes\n\nHello!', logprobs: null, finish_reason: 'stop' },
      { index: 1, text: 'Hi!', logprobs: null, finish_reason: 'stop' },
    ]);
  });

  it('writes legacy SSE text choices and a single DONE marker', async () => {
    const { post } = await connect({
      streamFrames: [
        geminiStreamFrame({
          candidates: [{ content: { role: 'model', parts: [{ text: 'Hello!' }] } }],
        }),
        geminiStreamFrame({ candidates: [candidate(1, 'Secondary')] }),
        geminiStreamFrame({ candidates: [{ finishReason: 'STOP' }], usageMetadata }),
      ],
    });
    const response = await post({ model, prompt: 'Say hello.', stream: true, n: 2 });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    const data = response.body.split('\n').filter((line) => line.startsWith('data: '));
    expect(data.filter((line) => line === 'data: [DONE]')).toEqual(['data: [DONE]']);
    expect(data.at(-1)).toBe('data: [DONE]');
    const events = data.slice(0, -1).map((line) => JSON.parse(line.slice(6)));
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          object: 'text_completion',
          choices: [{ index: 0, text: 'Hello!', logprobs: null, finish_reason: null }],
        }),
        expect.objectContaining({
          object: 'text_completion',
          choices: [{ index: 0, text: '', logprobs: null, finish_reason: 'stop' }],
        }),
        expect.objectContaining({
          choices: [{ index: 0, text: '', logprobs: null, finish_reason: null }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        }),
      ]),
    );
    expect(response.body).not.toContain('"delta"');
    expect(response.body).not.toContain('Secondary');
  });

  it('keeps the regular Chat response format for its own route', async () => {
    const { post } = await connect({ generate: upstreamReply });
    const response = await post(
      { model, messages: [{ role: 'user', content: 'Say hello.' }] },
      '/v1/chat/completions',
    );
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      object: 'chat.completion',
      choices: [{ index: 0, message: { content: 'Hello!' } }],
    });
  });

  it('preserves a mid-stream error and terminates the legacy stream once', async () => {
    const { post } = await connect({
      streamFrames: [
        geminiStreamFrame({ candidates: [{ index: 0, content: { parts: [{ text: 'Hi' }] } }] }),
        geminiStreamFrame({ error: { code: 503, status: 'UNAVAILABLE', message: 'Try again' } }),
      ],
    });
    const response = await post({ model, prompt: 'Say hello.', stream: true });
    expect(response.statusCode).toBe(200);
    const data = response.body.split('\n').filter((line) => line.startsWith('data: '));
    expect(data.filter((line) => line === 'data: [DONE]')).toEqual(['data: [DONE]']);
    expect(data.at(-1)).toBe('data: [DONE]');
    expect(data.slice(0, -1).map((line) => JSON.parse(line.slice(6)))).toEqual([
      expect.objectContaining({ object: 'text_completion' }),
      expect.objectContaining({ error: expect.objectContaining({ message: expect.any(String) }) }),
    ]);
  });
});
