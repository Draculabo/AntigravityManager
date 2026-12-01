import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicController } from '@/server/gateway/modules/anthropic/anthropic.controller';
import { AnthropicService } from '@/server/gateway/modules/anthropic/anthropic.service';
import { ProxyGuard } from '@/server/gateway/guards/proxy.guard';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import { createGateway, createLease, createUpstream } from './proxy-real-path.harness';
import { PIXEL_PNG } from '../fixtures/image-content';

vi.mock('@/modules/proxy-gateway/opencode-sync/opencode-credentials', () => ({
  openCodeCredentialService: { matches: () => false },
}));
vi.mock('@/server/gateway/common/utils/request-user-agent', async (original) => ({
  ...(await original<typeof import('@/server/gateway/common/utils/request-user-agent')>()),
  resolveRequestUserAgent: async () => 'antigravity-local-count-fixture',
}));

const previous = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
const apps: NestFastifyApplication[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  setServerConfig(previous);
});
const payload = {
  model: 'claude-sonnet-4-6',
  messages: [{ role: 'user', content: 'Count this input.' }],
};
async function fixture() {
  const upstream = createUpstream({
    countTokens: () => {
      throw new Error('Local counting must not call the provider');
    },
  });
  const lease = createLease([]);
  const service = createGateway(upstream, lease).anthropicService;
  const count = vi.spyOn(service, 'handleAnthropicCountTokensWithSource');
  @Module({
    controllers: [AnthropicController],
    providers: [ProxyGuard, { provide: AnthropicService, useValue: service }],
  })
  class CountModule {}
  setServerConfig({ ...DEFAULT_APP_CONFIG.proxy, api_key: 'synthetic-local-count-key' });
  const app = await NestFactory.create<NestFastifyApplication>(CountModule, new FastifyAdapter(), {
    logger: false,
  });
  apps.push(app);
  await app.init();
  return { app, count, lease, upstream };
}
const headers = { authorization: 'Bearer synthetic-local-count-key' };

describe('Anthropic local count HTTP contract', () => {
  it('returns a local count with no available provider account or upstream request', async () => {
    const f = await fixture();
    const reply = await f.app.inject({
      method: 'POST',
      url: '/v1/messages/count_tokens',
      headers,
      payload,
    });
    expect(reply.statusCode).toBe(200);
    expect(reply.headers['x-agm-count-tokens-source']).toBe('estimated');
    expect(reply.headers['x-agm-count-tokens-reason']).toBe('anthropic-local');
    expect(reply.json()).toEqual({ input_tokens: expect.any(Number) });
    expect(reply.json().input_tokens).toBeGreaterThan(0);
    expect(f.lease.getNextToken).not.toHaveBeenCalled();
    expect(f.upstream.countTokensInternal).not.toHaveBeenCalled();
  });

  it.each([undefined, 'Bearer wrong-key'])(
    'denies %s before local estimation',
    async (authorization) => {
      const f = await fixture();
      const reply = await f.app.inject({
        method: 'POST',
        url: '/v1/messages/count_tokens',
        headers: authorization ? { authorization } : {},
        payload,
      });
      expect(reply.statusCode).toBe(401);
      expect(f.count).not.toHaveBeenCalled();
      expect(f.upstream.countTokensInternal).not.toHaveBeenCalled();
    },
  );

  it.each([
    { body: { system: 'Test', messages: [{ role: 'user', content: 'Hello world' }] }, tokens: 8 },
    { body: { model: 'gemini-3.8-flash-high', messages: 'wrong' }, tokens: 13 },
    {
      body: {
        ...payload,
        system: 'Test',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AQ==' } },
            ],
          },
        ],
      },
      tokens: 263,
    },
  ])('returns a local compatibility estimate of $tokens', async ({ body, tokens }) => {
    const f = await fixture();
    const reply = await f.app.inject({
      method: 'POST',
      url: '/v1/messages/count_tokens',
      headers,
      payload: body,
    });
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({ input_tokens: tokens });
    expect(reply.headers['x-agm-count-tokens-source']).toBe('estimated');
    expect(f.lease.getNextToken).not.toHaveBeenCalled();
    expect(f.upstream.countTokensInternal).not.toHaveBeenCalled();
  });

  it('retains the existing tool estimate and ignores output limits for a structured count', async () => {
    const f = await fixture();
    const reply = await f.app.inject({
      method: 'POST',
      url: '/v1/messages/count_tokens',
      headers,
      payload: {
        model: 'gemini-3.8-flash-high',
        system: 'Test',
        max_tokens: 16,
        maxTokens: 32,
        messages: [{ role: 'user', content: 'Hello world' }],
        tools: [
          {
            name: 'lookup',
            description: 'Find a color',
            input_schema: { type: 'object', properties: { color: { type: 'string' } } },
          },
        ],
      },
    });
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({ input_tokens: 54 });
  });

  it.each([
    { route: '/v1/messages/count_tokens', data: '@@@=' },
    { route: '/v1/messages', data: 'AQ==' },
  ])('rejects an inadmissible image on $route', async ({ route, data }) => {
    const f = await fixture();
    const reply = await f.app.inject({
      method: 'POST',
      url: route,
      headers,
      payload: {
        ...payload,
        messages: [
          {
            role: 'user',
            content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }],
          },
        ],
      },
    });
    expect(reply.statusCode).toBe(400);
    expect(reply.json()).toMatchObject({ type: 'error', error: { type: 'invalid_request_error' } });
    expect(f.lease.getNextToken).not.toHaveBeenCalled();
    expect(f.upstream.countTokensInternal).not.toHaveBeenCalled();
  });

  it('counts submitted historical images independently of the generation send window', async () => {
    const f = await fixture();
    const input = {
      ...payload,
      messages: [
        {
          role: 'user',
          content: [0, 1].map(() => ({
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: PIXEL_PNG.toString('base64') },
          })),
        },
        { role: 'assistant', content: 'Received both.' },
        { role: 'user', content: 'Compare both.' },
      ],
    };
    const before = await f.app.inject({
      method: 'POST',
      url: '/v1/messages/count_tokens',
      headers,
      payload: input,
    });
    setServerConfig({
      ...DEFAULT_APP_CONFIG.proxy,
      api_key: 'synthetic-local-count-key',
      image_scheduler: {
        ...DEFAULT_APP_CONFIG.proxy.image_scheduler,
        send_window_enabled: true,
        send_window_count: 1,
      },
    });
    const after = await f.app.inject({
      method: 'POST',
      url: '/v1/messages/count_tokens',
      headers,
      payload: input,
    });
    expect({ status: after.statusCode, body: after.json() }).toEqual({
      status: before.statusCode,
      body: before.json(),
    });
    expect(before.statusCode).toBe(200);
    expect(f.upstream.countTokensCalls).toEqual([]);
  });
});
