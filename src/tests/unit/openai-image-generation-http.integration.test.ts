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
import {
  IMAGE_QUOTA_REFRESH,
  OpenAIOperations,
} from '@/server/gateway/modules/openai/openai-operations.service';
import { OpenAIService } from '@/server/gateway/modules/openai/openai.service';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import { PIXEL_JPEG, PIXEL_PNG } from '../fixtures/image-content';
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
const png = PIXEL_PNG.toString('base64');
const jpeg = PIXEL_JPEG.toString('base64');
const headers = { authorization: 'Bearer synthetic-image-key' };
const prompt = 'A blue square';
type ImageRoute = 'generations' | 'edits';

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  setServerConfig(previous);
});

async function createSurface(upstream: ReturnType<typeof createUpstream>, route: ImageRoute) {
  setServerConfig({ ...DEFAULT_APP_CONFIG.proxy, api_key: 'synthetic-image-key' });
  const lease = createLease([createAccount('image-http-fixture')]);
  const { openAIService } = createGateway(upstream, lease);
  const refreshQuota = vi.fn(async () => undefined);
  @Module({
    controllers: [OpenAIMediaController],
    providers: [
      ProxyGuard,
      OpenAIOperations,
      { provide: OpenAIService, useValue: openAIService },
      { provide: IMAGE_QUOTA_REFRESH, useValue: refreshQuota },
    ],
  })
  class ImageHttpModule {}
  const app = await NestFactory.create<NestFastifyApplication>(
    ImageHttpModule,
    new FastifyAdapter(),
    { logger: false },
  );
  apps.push(app);
  await app.register(fastifyMultipart);
  await app.listen(0, '127.0.0.1');
  const url = (await app.getUrl()) + '/v1/images/' + route;
  return {
    refreshQuota,
    post: (fields: { n?: number | string; response_format?: string }) => {
      if (route === 'edits') {
        const body = new FormData();
        body.set('prompt', prompt);
        body.set(
          'image',
          new Blob([Uint8Array.from(PIXEL_PNG)], { type: 'image/png' }),
          'source.png',
        );
        for (const [name, value] of Object.entries(fields)) {
          body.set(name, String(value));
        }
        return fetch(url, { method: 'POST', headers, body });
      }
      return fetch(url, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, ...fields }),
      });
    },
  };
}

function geminiImage(mimeType: string, data: string) {
  return {
    candidates: [
      { content: { parts: [{ inlineData: { mimeType, data } }] }, finishReason: 'STOP' },
    ],
  };
}

describe.each<ImageRoute>(['generations', 'edits'])('OpenAI image %s HTTP', (route) => {
  it('dispatches two single-candidate requests concurrently and returns their Data URLs', async () => {
    const release = Promise.withResolvers<void>();
    const upstream = createUpstream({
      generate: async () => {
        const callNumber = upstream.calls.length;
        await release.promise;
        return callNumber === 1 ? geminiImage('image/png', png) : geminiImage('image/jpeg', jpeg);
      },
    });
    const { post, refreshQuota } = await createSurface(upstream, route);
    const pending = post({ n: 2, response_format: 'url' });
    try {
      await vi.waitFor(() => expect(upstream.calls).toHaveLength(2));
    } finally {
      release.resolve();
    }
    const response = await pending;
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 200,
      body: {
        created: expect.any(Number),
        data: [{ url: `data:image/png;base64,${png}` }, { url: `data:image/jpeg;base64,${jpeg}` }],
      },
    });
    expect(upstream.calls.map(({ body }) => body.request.generationConfig?.candidateCount)).toEqual(
      [1, 1],
    );
    expect(new Set(upstream.calls.map(({ body }) => body.requestId)).size).toBe(2);
    if (route === 'edits') {
      for (const { body } of upstream.calls) {
        expect(body.request.contents[0]?.parts).toEqual([
          { text: prompt },
          { inlineData: { mimeType: 'image/png', data: png } },
        ]);
      }
    }
    expect(refreshQuota).toHaveBeenCalledOnce();
  });

  it('returns the successful image in the default Base64 format when another request fails', async () => {
    const upstream = createUpstream({
      generate: () => {
        if (upstream.calls.length === 1) {
          throw new UpstreamRequestError({ status: 400, message: 'Invalid argument' });
        }
        return geminiImage('image/png', png);
      },
    });
    const { post, refreshQuota } = await createSurface(upstream, route);
    const response = await post({ n: 2 });
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 200,
      body: { created: expect.any(Number), data: [{ b64_json: png }] },
    });
    expect(upstream.calls).toHaveLength(2);
    expect(refreshQuota).toHaveBeenCalledOnce();
  });

  it('validates the image count before contacting upstream and preserves all-failed errors', async () => {
    const upstream = createUpstream({
      generate: () => {
        throw new UpstreamRequestError({ status: 400, message: 'Invalid argument' });
      },
    });
    const { post, refreshQuota } = await createSurface(upstream, route);
    const invalid = await post({ n: 11 });
    expect({ status: invalid.status, body: await invalid.text() }).toEqual({
      status: 400,
      body: 'Invalid n: expected an integer between 1 and 10',
    });
    expect(upstream.calls).toHaveLength(0);
    const failure = await post({ n: 2 });
    expect(failure.status).toBe(400);
    expect(await failure.json()).toMatchObject({ error: { type: 'invalid_request_error' } });
    expect(upstream.calls).toHaveLength(2);
    expect(refreshQuota).not.toHaveBeenCalled();
  });
});
