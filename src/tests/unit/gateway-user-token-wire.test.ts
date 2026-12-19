// @vitest-environment node
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Body, Controller, Get, HttpCode, Module, Post, UseGuards } from '@nestjs/common';
import { APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import {
  completeCurrentUpstreamAttempt,
  startCurrentUpstreamAttempt,
  TrafficAuditContextInterceptor,
} from '@/modules/proxy-gateway/audit/traffic-audit-context';
import {
  closeGatewayUserTokenStore,
  getGatewayUserTokenStore,
} from '@/modules/proxy-gateway/user-tokens/gateway-user-token.store';
import type { GatewayUserTokenSettings } from '@/modules/proxy-gateway/user-tokens/gateway-user-token.schema';
import { AdminGuard } from '@/server/gateway/guards/admin.guard';
import { assertGatewayUserTokenModel } from '@/server/gateway/guards/gateway-user-token-policy';
import { ProxyGuard } from '@/server/gateway/guards/proxy.guard';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';
import { GeminiController } from '@/server/gateway/modules/gemini/gemini.controller';
import { GeminiService } from '@/server/gateway/modules/gemini/gemini.service';
import { OpenAIModelsController } from '@/server/gateway/modules/openai/openai-models.controller';
import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import { OpenAIService } from '@/server/gateway/modules/openai/openai.service';
import { attachOpenAIResponsesWebSocketServer } from '@/server/gateway/modules/openai/responses/openai-responses-websocket.server';
import { createFastifyAdapter } from '@/server/main';
import { getServerConfig, setServerConfig } from '@/server/server-config';

vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});

const fixture = vi.hoisted(() => ({ directory: '' }));
vi.mock('@/shared/platform/paths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/platform/paths')>()),
  getProxyStateDir: () => fixture.directory,
}));
vi.mock('@/modules/proxy-gateway/opencode-sync/opencode-credentials', () => ({
  openCodeCredentialService: { matches: (key: string | null) => key === 'integration-opencode' },
}));

const proxyConfig = { ...DEFAULT_APP_CONFIG.proxy, api_key: 'integration-primary' };
const originalConfig = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
const received = vi.fn();
const settings: GatewayUserTokenSettings = {
  name: 'Fixture',
  description: '',
  enabled: true,
  expiresAt: null,
  models: ['fixture-model'],
  allowedCidrs: [],
  requestsPerMinute: null,
  tokenBudget: null,
};
const payload = { model: 'fixture-model', messages: [], max_tokens: 4 };

function bearer(secret: string) {
  return { authorization: `Bearer ${secret}` };
}

@Controller()
class TokenFixtureController {
  @Get('internal/token-fixture-admin')
  @UseGuards(AdminGuard)
  admin() {
    return { ok: true };
  }

  @Get('v1/thinking/sessions/fixture')
  @UseGuards(ProxyGuard)
  thinking() {
    return { ok: true };
  }

  @Post(['v1/chat/completions', 'v1/responses', 'responses', 'responses/compact'])
  @UseGuards(ProxyGuard)
  @HttpCode(200)
  generate(@Body() body: { model: string }) {
    assertGatewayUserTokenModel(body.model);
    received(body);
    const attempt = startCurrentUpstreamAttempt({
      endpoint: '/fixture',
      model: body.model,
      operation: 'generateContent',
      usageScope: 'generation',
    });
    const completion = {
      outcome: 'completed' as const,
      status: 200,
      usage: { inputTokens: 2, outputTokens: 3 },
    };
    completeCurrentUpstreamAttempt(attempt, completion);
    completeCurrentUpstreamAttempt(attempt, completion);
    return { ok: true };
  }
}

@Module({
  controllers: [TokenFixtureController, OpenAIModelsController, GeminiController],
  providers: [
    AdminGuard,
    ProxyGuard,
    OpenAIOperations,
    { provide: OpenAIService, useValue: {} },
    {
      provide: GeminiService,
      useValue: {
        handleGeminiGenerateContent: async (model: string, request: unknown) => {
          received({ model, request });
          return { candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] } }] };
        },
      },
    },
    { provide: APP_INTERCEPTOR, useClass: TrafficAuditContextInterceptor },
    {
      provide: AccountLeaseService,
      useValue: {
        getAllRawQuotaModels: () => new Set(['gemini-3-flash', 'claude-sonnet-4-6']),
        getAllCollectedModels: () => new Set(['gemini-3-flash', 'claude-sonnet-4-6']),
        getQuotaSummary: (id?: string) => [
          {
            id: 'fixture-model',
            remaining_percent: id?.startsWith('1') ? 30 : 60,
            reset_time: null,
          },
          { id: 'hidden-model', remaining_percent: 80, reset_time: null },
        ],
        getModelDetailAvailability: () => 'available',
      },
    },
  ],
})
class TokenFixtureModule {}

let app: NestFastifyApplication | undefined;
async function startHttp() {
  const adapter = createFastifyAdapter();
  app = await NestFactory.create<NestFastifyApplication>(TokenFixtureModule, adapter, {
    logger: false,
  });
  await app.init();
  return adapter.getInstance();
}

beforeEach(() => {
  fixture.directory = mkdtempSync(join(tmpdir(), 'gateway-user-token-wire-'));
  received.mockClear();
  setServerConfig(proxyConfig);
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  closeGatewayUserTokenStore();
  rmSync(fixture.directory, { recursive: true });
  setServerConfig(originalConfig);
});

describe('gateway user tokens on the wire', () => {
  it('requires explicit authentication and returns only quota within the caller scope', async () => {
    const server = await startHttp();
    const url = '/v1/quota';
    setServerConfig({ ...proxyConfig, api_key: '' });
    expect((await server.inject({ url })).statusCode).toBe(401);
    setServerConfig(proxyConfig);
    for (const [accountId, expected] of [
      ['11111111-1111-4111-8111-111111111111', 30],
      ['22222222-2222-4222-8222-222222222222', 60],
    ] as const) {
      const { secret } = getGatewayUserTokenStore().create({ ...settings, accountId });
      const reply = await server.inject({ url, headers: bearer(secret) });
      expect(reply.statusCode).toBe(200);
      expect(reply.headers['cache-control']).toBe('no-store');
      expect(reply.json()).toEqual({
        object: 'quota',
        models: [{ id: 'fixture-model', remaining_percent: expected, reset_time: null }],
      });
    }
    expect((await server.inject({ url, headers: bearer(proxyConfig.api_key) })).statusCode).toBe(
      200,
    );
    expect(received).not.toHaveBeenCalled();
  });

  it('restricts account-bound generation to native Gemini routes', async () => {
    const server = await startHttp();
    const { secret } = getGatewayUserTokenStore().create({
      ...settings,
      accountId: '11111111-1111-4111-8111-111111111111',
    });
    const headers = bearer(secret);
    const blocked = await server.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers,
      payload,
    });
    expect(blocked.statusCode).toBe(403);
    expect(received).not.toHaveBeenCalled();

    const native = await server.inject({
      method: 'POST',
      url: '/v1beta/models/fixture-model:generateContent',
      headers,
      payload: { contents: [{ role: 'user', parts: [{ text: 'Check native routing.' }] }] },
    });
    expect(native.statusCode).toBe(200);
  });

  it('routes a coding tool through the existing model and credential policies', async () => {
    const server = await startHttp();
    const issued = getGatewayUserTokenStore().create({ ...settings, models: ['gemini-3-flash'] });
    const headers = bearer(issued.secret);
    const modelRoute = '/agent/openclaw/v1/models';
    const chatRoute = '/agent/openclaw/v1/chat/completions';
    const canonical = await server.inject({ url: '/v1/models', headers });
    const scoped = await server.inject({ url: modelRoute, headers });
    expect(canonical.statusCode).toBe(200);
    expect(scoped.statusCode).toBe(200);
    expect(scoped.json()).toEqual(canonical.json());
    expect((await server.inject({ url: `${modelRoute}/gemini-3-flash`, headers })).statusCode).toBe(
      200,
    );
    expect((await server.inject({ url: modelRoute })).statusCode).toBe(401);
    expect(
      (await server.inject({ method: 'POST', url: chatRoute, headers, payload })).statusCode,
    ).toBe(403);
    expect(received).not.toHaveBeenCalled();

    const allowed = { ...payload, model: 'gemini-3-flash' };
    const generated = await server.inject({
      method: 'POST',
      url: chatRoute,
      headers,
      payload: allowed,
    });
    expect(generated.statusCode).toBe(200);
    expect(received).toHaveBeenCalledExactlyOnceWith(allowed);
    for (const url of [
      '/agent/unknown/v1/models',
      '/agent/openclaw/internal/token-fixture-admin',
    ]) {
      expect((await server.inject({ url, headers: bearer(proxyConfig.api_key) })).statusCode).toBe(
        404,
      );
    }
  });

  it('keeps the existing key scope and rejects untrusted forwarded sources and account overrides', async () => {
    const server = await startHttp();
    const store = getGatewayUserTokenStore();
    const local = store.create({ ...settings, allowedCidrs: ['127.0.0.0/8'] });
    const remote = store.create({ ...settings, allowedCidrs: ['203.0.113.0/24'] });
    const headers = { 'x-api-key': local.secret };
    expect(
      (await server.inject({ url: '/v1/models', headers, remoteAddress: '127.0.0.1' })).statusCode,
    ).toBe(200);
    expect(
      (
        await server.inject({
          url: '/v1/models',
          remoteAddress: '127.0.0.1',
          headers: { ...bearer(remote.secret), 'x-forwarded-for': '203.0.113.12' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.inject({
          url: '/v1/models',
          remoteAddress: '127.0.0.1',
          headers: { ...headers, 'x-account-id': 'unavailable' },
        })
      ).statusCode,
    ).toBe(403);
    for (const url of ['/v1/thinking/sessions/fixture', '/internal/token-fixture-admin']) {
      expect(
        (await server.inject({ url, headers, remoteAddress: '127.0.0.1' })).statusCode,
      ).toBeGreaterThanOrEqual(400);
      expect((await server.inject({ url, headers: bearer(proxyConfig.api_key) })).statusCode).toBe(
        200,
      );
    }
    setServerConfig({ ...proxyConfig, api_key: '' });
    expect((await server.inject({ url: '/v1/models' })).statusCode).toBe(401);
    expect(
      (await server.inject({ url: '/v1/models', headers: bearer('integration-opencode') }))
        .statusCode,
    ).toBe(200);
  });

  it('admits Responses model queries as scoped reads without spending generation budget', async () => {
    setServerConfig({ ...proxyConfig, only_raw_quota_models: true });
    const server = await startHttp();
    const store = getGatewayUserTokenStore();
    const issued = store.create({
      ...settings,
      models: ['gemini-3-flash'],
      tokenBudget: { kind: 'total', limit: 1 },
    });
    const headers = bearer(issued.secret);
    const versioned = await server.inject({ url: '/v1/responses/models', headers });
    const query = `?key=${encodeURIComponent(issued.secret)}`;
    const list = await server.inject({ url: `/responses/models${query}` });
    const available = await server.inject({ url: `/responses/models/gemini-3-flash${query}` });
    const denied = await server.inject({ url: `/responses/models/claude-sonnet-4-6${query}` });
    const unrestricted = await server.inject({
      url: '/responses/models/claude-sonnet-4-6',
      headers: bearer(proxyConfig.api_key),
    });

    expect(versioned.statusCode).toBe(200);
    expect({ status: list.statusCode, body: list.json() }).toEqual({
      status: 200,
      body: versioned.json(),
    });
    expect(list.json()).toEqual({
      object: 'list',
      data: [expect.objectContaining({ id: 'gemini-3-flash' })],
    });
    expect(available.statusCode).toBe(200);
    expect(available.json()).toMatchObject({ id: 'gemini-3-flash', object: 'model' });
    expect(denied.statusCode).toBe(404);
    expect(denied.json()).toMatchObject({ error: { code: 'model_not_found' } });
    expect(unrestricted.statusCode).toBe(200);
    expect(store.list().find(({ id }) => id === issued.token.id)?.usage).toMatchObject({
      requests: 0,
      budgetUsedTokens: 0,
    });
  });

  it('reserves the wrapped Gemini output limit on the bare generation path', async () => {
    const server = await startHttp();
    const issued = getGatewayUserTokenStore().create({
      ...settings,
      tokenBudget: { kind: 'total', limit: 100 },
    });
    const send = (maxOutputTokens: number) =>
      server.inject({
        method: 'POST',
        url: '/v1beta/models/fixture-model',
        headers: bearer(issued.secret),
        payload: {
          request: {
            contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
            generationConfig: { maxOutputTokens },
          },
        },
      });

    const blocked = await send(100);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: { status: 'RESOURCE_EXHAUSTED' } });
    expect(received).not.toHaveBeenCalled();

    const allowed = await send(8);
    expect(allowed.statusCode).toBe(200);
    expect(received).toHaveBeenCalledExactlyOnceWith({
      model: 'models/fixture-model',
      request: {
        contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
        generationConfig: { maxOutputTokens: 8 },
      },
    });
  });

  it('charges a compressed generation once and rates the next call before upstream', async () => {
    const server = await startHttp();
    const store = getGatewayUserTokenStore();
    const issued = store.create({
      ...settings,
      requestsPerMinute: 1,
      tokenBudget: { kind: 'total', limit: 100 },
    });
    const rawPayload = gzipSync(JSON.stringify(payload));
    const request = {
      method: 'POST' as const,
      url: '/v1/chat/completions',
      headers: {
        ...bearer(issued.secret),
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      payload: rawPayload,
    };
    expect((await server.inject(request)).statusCode).toBe(200);
    await vi.waitFor(() =>
      expect(store.list().find(({ id }) => id === issued.token.id)?.usage.budgetUsedTokens).toBe(5),
    );
    const next = await server.inject(request);
    expect(next.statusCode).toBe(429);
    expect(Number(next.headers['retry-after'])).toBeGreaterThan(0);
    expect(next.json()).toMatchObject({ error: { code: 'rate_limit_exceeded' } });
    expect(received).toHaveBeenCalledTimes(1);
    expect(store.list().find(({ id }) => id === issued.token.id)?.usage).toMatchObject({
      requests: 1,
      inputTokens: 2,
      outputTokens: 3,
      budgetUsedTokens: 5,
    });
  });

  it.each(['/v1/chat/completions', '/v1/responses', '/responses', '/responses/compact'])(
    'reserves the camel-case output limit for each candidate on %s',
    async (url) => {
      const server = await startHttp();
      const issued = getGatewayUserTokenStore().create({
        ...settings,
        tokenBudget: { kind: 'total', limit: 100 },
      });
      const request = {
        method: 'POST' as const,
        url,
        headers: bearer(issued.secret),
      };

      const multiple = await server.inject({
        ...request,
        payload: { model: payload.model, messages: [], n: 2, maxOutputTokens: 70 },
      });
      expect(multiple.statusCode).toBe(429);
      expect(multiple.json()).toMatchObject({ error: { code: 'rate_limit_exceeded' } });
      expect(received).not.toHaveBeenCalled();

      const single = await server.inject({
        ...request,
        payload: { model: payload.model, messages: [], n: 1, maxOutputTokens: 70 },
      });
      expect(single.statusCode).toBe(200);
      expect(received).toHaveBeenCalledTimes(1);
    },
  );

  it('budgets each requested candidate and revalidates a WebSocket query key after rotation', async () => {
    const store = getGatewayUserTokenStore();
    const issued = store.create({ ...settings, tokenBudget: { kind: 'total', limit: 100 } });
    const guard = new ProxyGuard();
    const server = createServer();
    const streamRequest = vi.fn(async () =>
      of(
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"hello"}\n\n',
      ),
    );
    const detach = attachOpenAIResponsesWebSocketServer(server, {
      isAuthorized: (request) => {
        guard.authorizeWebSocket(request);
        return true;
      },
      resolveUserToken: (request) => guard.authorizeWebSocket(request),
      streamRequest,
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a loopback TCP port');
    }
    const socket = new WebSocket(
      `ws://127.0.0.1:${address.port}/v1/responses?key=${encodeURIComponent(issued.secret)}`,
    );
    try {
      await once(socket, 'open');
      const request = {
        type: 'response.create',
        model: 'fixture-model',
        input: [],
        maxOutputTokens: 64,
      };
      const overBudget = once(socket, 'message');
      socket.send(JSON.stringify({ ...request, n: 2 }));
      const [rejected] = await overBudget;
      expect(JSON.parse(String(rejected))).toMatchObject({
        type: 'error',
        error: { type: 'rate_limit_error', message: 'Gateway token limit reached' },
      });
      expect(streamRequest).not.toHaveBeenCalled();

      const frame = JSON.stringify({ ...request, n: 1 });
      const first = once(socket, 'message');
      socket.send(frame);
      const [chunk] = await first;
      expect(String(chunk)).toContain('hello');
      expect(store.rotate(issued.token.id)?.token.id).toBe(issued.token.id);
      const second = once(socket, 'message');
      socket.send(frame);
      const [failure] = await second;
      expect(JSON.parse(String(failure))).toMatchObject({
        type: 'error',
        error: { message: 'Gateway token is invalid or inactive' },
      });
      expect(streamRequest).toHaveBeenCalledTimes(1);
    } finally {
      socket.terminate();
      detach();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
