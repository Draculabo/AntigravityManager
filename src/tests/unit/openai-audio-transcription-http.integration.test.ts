// @vitest-environment node

import fastifyMultipart from '@fastify/multipart';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { UpstreamRequestError } from '@/server/gateway/common/exceptions/upstream-request.exception';
import { ProxyGuard } from '@/server/gateway/guards/proxy.guard';
import { OpenAIMediaController } from '@/server/gateway/modules/openai/openai-media.controller';
import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import { OpenAIService } from '@/server/gateway/modules/openai/openai.service';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import {
  createAccount,
  createGateway,
  createLease,
  createUpstream,
} from './proxy-real-path.harness';

vi.mock('@/server/gateway/common/utils/request-user-agent', async (original) => ({
  ...(await original<typeof import('@/server/gateway/common/utils/request-user-agent')>()),
  resolveRequestUserAgent: async () => 'antigravity/test',
}));

const previous = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
const apps: NestFastifyApplication[] = [];
const wav = Uint8Array.from(
  Buffer.from(
    '524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000',
    'hex',
  ),
);
const upstreamTranscript = {
  candidates: [
    {
      content: {
        parts: [
          { thought: true, text: 'Internal analysis.' },
          { text: 'A blue square.' },
          { text: ' A red circle.' },
        ],
      },
      finishReason: 'STOP',
    },
  ],
};

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  setServerConfig(previous);
});

async function createSurface(
  upstream = createUpstream({ generate: upstreamTranscript }),
  lease = createLease([createAccount('audio-fixture')]),
) {
  setServerConfig({ ...DEFAULT_APP_CONFIG.proxy, api_key: 'audio-fixture-key' });
  const { openAIService } = createGateway(upstream, lease);
  @Module({
    controllers: [OpenAIMediaController],
    providers: [ProxyGuard, OpenAIOperations, { provide: OpenAIService, useValue: openAIService }],
  })
  class AudioHttpModule {}
  const app = await NestFactory.create<NestFastifyApplication>(
    AudioHttpModule,
    new FastifyAdapter(),
    { logger: false },
  );
  apps.push(app);
  await app.register(fastifyMultipart);
  await app.listen(0, '127.0.0.1');
  const url = (await app.getUrl()) + '/v1/audio/transcriptions';
  return {
    upstream,
    post: (body: FormData | string) =>
      fetch(url, {
        method: 'POST',
        headers: {
          authorization: 'Bearer audio-fixture-key',
          ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
        },
        body,
      }),
  };
}

describe('OpenAI audio transcription HTTP', () => {
  it('reads a real multipart file and returns only the first transcript part', async () => {
    const { post, upstream } = await createSurface();
    const form = new FormData();
    form.set('file', new Blob([wav]), 'voice.WAV');
    form.set('response_format', 'srt');
    const response = await post(form);
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 200,
      body: { text: 'A blue square. A red circle.' },
    });
    const [call] = upstream.calls;
    expect(upstream.calls).toHaveLength(1);
    expect(call.body).toMatchObject({
      model: 'gemini-3.8-flash-high',
      requestType: 'text',
      request: {
        contents: [
          {
            parts: [
              { text: 'Generate a transcript of the speech.' },
              { inlineData: { mimeType: 'audio/wav', data: Buffer.from(wav).toString('base64') } },
            ],
          },
        ],
      },
    });
  });

  it('uses the uploaded model and prompt and preserves an upstream 400', async () => {
    const upstream = createUpstream({
      generate: () => {
        throw new UpstreamRequestError({ status: 400, message: 'Invalid audio' });
      },
    });
    const { post } = await createSurface(upstream);
    const form = new FormData();
    form.set('file', new Blob([wav]), 'voice.wav');
    form.set('model', 'gemini-3.8-flash-high');
    form.set('prompt', 'Transcribe in English.');
    const response = await post(form);
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 400,
      body: {
        error: { code: 'transcription_failed', type: 'upstream_error', message: 'Invalid audio' },
      },
    });
    expect(upstream.calls[0]?.body.model).toBe('gemini-3.8-flash-high');
    expect(upstream.calls[0]?.body.request.contents[0]?.parts[0]).toEqual({
      text: 'Transcribe in English.',
    });
  });

  it('rejects missing, unsupported and oversized file input before calling Google', async () => {
    const { post, upstream } = await createSurface();
    const missing = new FormData();
    missing.set('model', 'gemini-3-flash');
    const unsupported = new FormData();
    unsupported.set('file', new Blob([wav]), 'voice.zip');
    const oversized = new FormData();
    oversized.set('file', new Blob([new Uint8Array(15 * 1024 * 1024 + 1)]), 'voice.wav');
    const cases = [
      { input: '{}', status: 400, code: 'invalid_multipart' },
      { input: missing, status: 400, code: 'missing_file' },
      { input: unsupported, status: 400, code: 'unsupported_audio_format' },
      { input: oversized, status: 413, code: 'audio_too_large' },
    ];
    for (const { input, status, code } of cases) {
      const response = await post(input);
      expect({ status: response.status, body: await response.json() }).toMatchObject({
        status,
        body: { error: { type: 'invalid_request_error', code } },
      });
    }
    expect(upstream.calls).toHaveLength(0);
  });

  it.each(['whisper-1', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe'])(
    'routes %s through the default transcription model',
    async (model) => {
      const { post, upstream } = await createSurface();
      const form = new FormData();
      form.set('file', new Blob([wav]), 'clip.wav');
      form.set('model', model);
      form.set('prompt', '  ');
      const response = await post(form);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-mapped-model')).toBe('gemini-3.8-flash-high');
      expect(upstream.calls[0]?.body.model).toBe('gemini-3.8-flash-high');
      expect(upstream.calls[0]?.body.request.contents[0]?.parts[0]?.text).toBe(
        'Generate a transcript of the speech.',
      );
    },
  );

  it('rejects an incompatible model before generation', async () => {
    const { post, upstream } = await createSurface();
    const form = new FormData();
    form.set('file', new Blob([wav]), 'voice.wav');
    form.set('model', 'gemini-3.8-flash-lite');
    const response = await post(form);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { type: 'invalid_request_error', code: 'model_not_supported' },
    });
    expect(upstream.calls).toHaveLength(0);
  });

  it('classifies an upstream audio refusal as a failed transcription', async () => {
    const upstream = createUpstream({
      generate: {
        candidates: [
          {
            content: { parts: [{ text: 'Please provide the audio file.' }] },
            finishReason: 'STOP',
          },
        ],
      },
    });
    const { post } = await createSurface(upstream);
    const form = new FormData();
    form.set('file', new Blob([wav]), 'voice.wav');
    const response = await post(form);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: { type: 'upstream_error', code: 'transcription_failed' },
    });
  });

  it('rotates to another account after a provider capacity error', async () => {
    const lease = createLease([createAccount('audio-first'), createAccount('audio-second')]);
    let attempts = 0;
    const upstream = createUpstream({
      generate: () => {
        if (attempts++ === 0) {
          throw new UpstreamRequestError({ status: 503, message: 'Model capacity exhausted' });
        }
        return upstreamTranscript;
      },
    });
    const { post } = await createSurface(upstream, lease);
    const form = new FormData();
    form.set('file', new Blob([wav]), 'voice.wav');
    const response = await post(form);
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 200,
      body: { text: 'A blue square. A red circle.' },
    });
    expect(upstream.calls).toHaveLength(2);
    expect(upstream.calls[0]?.accessToken).not.toBe(upstream.calls[1]?.accessToken);
  });
});
