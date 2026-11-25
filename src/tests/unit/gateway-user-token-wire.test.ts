// @vitest-environment node
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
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

@UseInterceptors(TrafficAuditContextInterceptor)
@Controller()
class TokenFixtureController {
  @Get('v1/models')
  @UseGuards(ProxyGuard)
  models() {
    return { ok: true };
  }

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

  @Post('v1/chat/completions')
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
  controllers: [TokenFixtureController],
  providers: [AdminGuard, ProxyGuard, TrafficAuditContextInterceptor],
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

  it('revalidates a live Responses WebSocket on its next frame after rotation', async () => {
    const store = getGatewayUserTokenStore();
    const issued = store.create(settings);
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
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/v1/responses`, {
      headers: bearer(issued.secret),
    });
    try {
      await once(socket, 'open');
      const frame = JSON.stringify({ type: 'response.create', model: 'fixture-model', input: [] });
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
