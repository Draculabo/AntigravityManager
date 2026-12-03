import { responsesIdentityFixture } from './responses-identity.fixture';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import * as paths from '@/shared/platform/paths';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import { ProxyGuard } from '@/server/gateway/guards/proxy.guard';
import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import { OpenAIResponsesController } from '@/server/gateway/modules/openai/responses/openai-responses.controller';
import { OpenAIResponsesStoreController } from '@/server/gateway/modules/openai/responses/openai-responses-store.controller';
import { OpenAIResponsesSessionService } from '@/server/gateway/modules/openai/responses/openai-responses-session.service';
import { createResponsesWebSocketOperations } from '@/server/gateway/modules/openai/responses/openai-responses-websocket.operations';
import { attachOpenAIResponsesWebSocketServer } from '@/server/gateway/modules/openai/responses/openai-responses-websocket.server';
import {
  createAccount,
  createGateway,
  createLease,
  createUpstream,
  geminiTextResponse,
  geminiStreamFrame,
} from './proxy-real-path.harness';

vi.mock('@/modules/proxy-gateway/opencode-sync/opencode-credentials', () => ({
  openCodeCredentialService: { matches: (token: string) => token === 'synthetic-owner-b' },
}));
vi.mock('@/server/gateway/common/utils/request-user-agent', async (original) => ({
  ...(await original<object>()),
  resolveRequestUserAgent: async () => 'responses-owner-test/1.0',
}));

const a = { authorization: 'Bearer synthetic-owner-a' };
const b = { 'x-api-key': 'synthetic-owner-b' };
const request = { model: 'gemini-3-flash', input: 'Private synthetic task' };
const identity = z.object({ id: z.string().min(1) });
const previous = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
const apps: NestFastifyApplication[] = [];
let proxyState: string;
beforeEach(async () => {
  proxyState = await mkdtemp(join(tmpdir(), 'agm-responses-owner-'));
  vi.spyOn(paths, 'getProxyStateDir').mockReturnValue(proxyState);
});
afterEach(async () => {
  try {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  } finally {
    setServerConfig(previous);
    vi.restoreAllMocks();
    await rm(proxyState, { recursive: true, force: true });
  }
});

async function fixture(upstreamOptions?: Parameters<typeof createUpstream>[0]) {
  const store = new OpenAIResponsesSessionService({});
  const lease = createLease([createAccount('owner-account')]);
  const upstream = createUpstream(
    upstreamOptions ?? {
      generate: geminiTextResponse('Private answer'),
      streamFrames: [geminiStreamFrame(geminiTextResponse('Private answer'))],
    },
  );
  const gateway = createGateway(upstream, lease);
  const operations = new OpenAIOperations(gateway.openAIService, undefined, undefined, store);
  @Module({
    controllers: [OpenAIResponsesController, OpenAIResponsesStoreController],
    providers: [
      ProxyGuard,
      { provide: OpenAIOperations, useValue: operations },
      { provide: OpenAIResponsesSessionService, useValue: store },
    ],
  })
  class OwnerTestModule {}
  setServerConfig({ ...DEFAULT_APP_CONFIG.proxy, api_key: 'synthetic-owner-a' });
  const app = await NestFactory.create<NestFastifyApplication>(
    OwnerTestModule,
    new FastifyAdapter(),
    { logger: false },
  );
  apps.push(app);
  await app.init();
  return { app, store, lease, upstream, operations, gateway };
}
function notFound(id: string, param = 'id') {
  return {
    error: {
      code: param === 'id' ? 'response_not_found' : 'previous_response_not_found',
      message: `${param === 'id' ? 'Response' : 'Previous response'} with id '${id}' not found.`,
      param,
      type: 'invalid_request_error',
    },
  };
}

describe('Responses HTTP generation controls', () => {
  it.each(['/v1/responses', '/responses'])(
    'requires a model for a new response on %s',
    async (url) => {
      const { app, upstream } = await fixture();
      const response = await app.inject({
        method: 'POST',
        url,
        headers: a,
        payload: { input: 'Reply with Hi.' },
      });
      expect(response.statusCode).toBe(400);
      expect(response.headers['content-type']).toContain('text/plain');
      expect(response.body).toBe('Invalid request: missing field `model`');
      expect(upstream.calls).toEqual([]);
    },
  );

  it.each(['reasoning_effort', 'reasoningEffort', 'thinkingLevel', 'thinking_level'])(
    'forwards candidate count and stop sequences and honors %s',
    async (effort) => {
      const { app, lease, upstream } = await fixture();
      const response = await app.inject({
        method: 'POST',
        url: '/v1/responses',
        headers: a,
        payload: {
          model: 'gemini-3.8-flash',
          input: 'Reply with Hi.',
          n: 2,
          stop: ['END'],
          [effort]: 'low',
        },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(lease.resolveDynamicModelForAccount).toHaveBeenCalledWith(
        'owner-account',
        'gemini-3.8-flash',
        'low',
        false,
      );
      expect(upstream.calls[0]?.body.request.generationConfig).toMatchObject({
        candidateCount: 2,
        stopSequences: ['END'],
      });
      expect(upstream.calls[0]?.body.request.contents).toContainEqual({
        role: 'user',
        parts: [{ text: 'Reply with Hi.' }],
      });
    },
  );

  const terminal = (index: number, text: string) => ({
    index,
    content: { role: 'model', parts: [{ text }] },
    finishReason: 'STOP',
  });

  it('uses candidate zero even if it is returned second in the upstream JSON', async () => {
    const { app } = await fixture({
      generate: { candidates: [terminal(1, 'Secondary answer'), terminal(0, 'Primary answer')] },
    });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers: a,
      payload: { ...request, n: 2, store: false },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().output).toMatchObject([
      { type: 'message', content: [{ type: 'output_text', text: 'Primary answer' }] },
    ]);
  });

  it('streams only the primary candidate and keeps the final usage', async () => {
    const { app, upstream } = await fixture({
      streamFrames: [
        geminiStreamFrame({ candidates: [terminal(1, 'Secondary answer')] }),
        geminiStreamFrame({ candidates: [terminal(0, 'Primary answer')] }),
        geminiStreamFrame({
          usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 },
        }),
      ],
    });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers: a,
      payload: { ...request, n: 2, stop: 'END', stream: true, store: false },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(upstream.calls[0]?.body.request.generationConfig).toMatchObject({
      candidateCount: 2,
      stopSequences: ['END'],
    });
    expect(response.body).not.toContain('Secondary answer');
    expect(response.body).toContain('Primary answer');
    expect(response.body).toContain('event: response.completed');
    expect(response.body).toContain('"total_tokens":18');
  });
});

describe('Responses history ownership at HTTP and WebSocket boundaries', () => {
  it('allows equivalent credential headers, rejects another accepted caller, and preserves the owner record', async () => {
    const { app, lease } = await fixture();
    const created = await app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers: a,
      payload: request,
    });
    expect(created.statusCode).toBe(200);
    const id = identity.parse(created.json()).id;
    for (const method of ['GET', 'DELETE'] as const) {
      const denied = await app.inject({ method, url: `/v1/responses/${id}`, headers: b });
      expect({ status: denied.statusCode, body: denied.json() }).toEqual({
        status: 404,
        body: notFound(id),
      });
    }
    for (const store of [undefined, false, true]) {
      for (const stream of [false, true]) {
        const denied = await app.inject({
          method: 'POST',
          url: '/v1/responses',
          headers: b,
          payload: { input: 'Continue', previous_response_id: id, store, stream },
        });
        expect({ status: denied.statusCode, body: denied.json() }).toEqual({
          status: 404,
          body: notFound(id, 'previous_response_id'),
        });
      }
    }
    expect(lease.getNextToken).toHaveBeenCalledTimes(1);
    const ownHeaders = { 'x-api-key': 'synthetic-owner-a' };
    const read = await app.inject({ url: `/v1/responses/${id}`, headers: ownHeaders });
    expect({ status: read.statusCode, body: read.json() }).toEqual({
      status: 200,
      body: created.json(),
    });
    const child = await app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers: ownHeaders,
      payload: { input: 'Continue', previous_response_id: id },
    });
    expect(child.statusCode).toBe(200);
    expect(child.json()).toMatchObject({ model: request.model });
    const childId = identity.parse(child.json()).id;
    expect((await app.inject({ url: `/v1/responses/${childId}`, headers: b })).statusCode).toBe(
      404,
    );
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/v1/responses/${id}`,
      headers: ownHeaders,
    });
    expect({ status: deleted.statusCode, body: deleted.json() }).toEqual({
      status: 200,
      body: { id, object: 'response.deleted', deleted: true },
    });
  });

  it('does not guess an owner for old records or reveal whether a rejected cursor exists', async () => {
    const { app, store, lease } = await fixture();
    store.save('resp_unknown', {
      identity: responsesIdentityFixture,
      model: request.model,
      inputItems: [{ role: 'user', content: 'Old private input' }],
      response: { id: 'resp_unknown', output: [] },
    });
    for (const headers of [a, b]) {
      for (const id of ['resp_unknown', 'resp_missing']) {
        for (const method of ['GET', 'DELETE'] as const) {
          const denied = await app.inject({ method, url: `/v1/responses/${id}`, headers });
          expect({ status: denied.statusCode, body: denied.json() }).toEqual({
            status: 404,
            body: notFound(id),
          });
        }
        const denied = await app.inject({
          method: 'POST',
          url: '/v1/responses',
          headers,
          payload: { ...request, previous_response_id: id },
        });
        expect({ status: denied.statusCode, body: denied.json() }).toEqual({
          status: 404,
          body: notFound(id, 'previous_response_id'),
        });
      }
    }
    expect(lease.getNextToken).not.toHaveBeenCalled();
    expect(store.getHistoryOwner('resp_unknown')).toBe('unknown');
    expect(store.get('resp_unknown')?.inputItems).toEqual([
      { role: 'user', content: 'Old private input' },
    ]);
  });

  it('keeps anonymous mode separate from presented credentials without requiring encryption', async () => {
    const { app } = await fixture();
    setServerConfig({ ...DEFAULT_APP_CONFIG.proxy, api_key: '' });
    const created = await app.inject({ method: 'POST', url: '/v1/responses', payload: request });
    const id = identity.parse(created.json()).id;
    expect(created.statusCode).toBe(200);
    expect((await app.inject({ url: `/v1/responses/${id}` })).statusCode).toBe(200);
    for (const headers of [a, b, { 'x-api-key': 'anonymous' }]) {
      expect((await app.inject({ url: `/v1/responses/${id}`, headers })).statusCode).toBe(404);
    }
  });

  it('publishes caller-owned history only after a streaming response completes', async () => {
    const { app, store } = await fixture();
    const created = await app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers: a,
      payload: { ...request, stream: true },
    });
    expect(created.statusCode).toBe(200);
    const event = created.body
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice(6))
      .filter((line) => line !== '[DONE]')
      .map((line) => JSON.parse(line))
      .find((value) => value.type === 'response.completed');
    const id = identity.parse(event.response).id;
    expect(store.getHistoryOwner(id)).not.toBe('unknown');
    expect((await app.inject({ url: `/v1/responses/${id}`, headers: a })).statusCode).toBe(200);
    expect((await app.inject({ url: `/v1/responses/${id}`, headers: b })).statusCode).toBe(404);
  });

  it('authenticates a WebSocket query key as the HTTP owner and forwards generation controls', async () => {
    const { app, operations, gateway, lease, upstream } = await fixture();
    const created = await app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers: a,
      payload: { ...request, model: 'gemini-3.8-flash' },
    });
    expect(created.statusCode).toBe(200);
    const { id } = identity.parse(created.json());
    const server = createServer();
    const guard = new ProxyGuard();
    const audit = vi.fn((_payload: unknown, _context: { url?: string }) => ({
      record: vi.fn(),
      finish: async () => {},
    }));
    const detach = attachOpenAIResponsesWebSocketServer(server, {
      ...createResponsesWebSocketOperations(operations, gateway.openAIService),
      createAudit: audit,
      isAuthorized: (incoming) => {
        try {
          guard.authorizeWebSocket(incoming);
          return true;
        } catch {
          return false;
        }
      },
    });
    const sockets: WebSocket[] = [];
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected loopback listener');
      }
      const url = `ws://127.0.0.1:${address.port}/v1/responses`;
      const connect = (suffix: string, headers?: { authorization: string }) => {
        const socket = new WebSocket(url + suffix, { headers });
        sockets.push(socket);
        return socket;
      };
      const socket = connect('?%6bey=synthetic-owner-a&session_id=fixture');
      await once(socket, 'open');
      const terminal = new Promise<unknown>((resolve, reject) => {
        socket.on('message', (data) => {
          const event = z
            .object({ type: z.string() })
            .passthrough()
            .parse(JSON.parse(data.toString()));
          if (
            event.type === 'response.completed' ||
            event.type === 'error' ||
            event.type === 'response.failed'
          ) {
            resolve(event);
          }
        });
        socket.once('error', reject);
      });
      socket.send(
        JSON.stringify({
          type: 'response.create',
          previous_response_id: id,
          input: [{ role: 'user', content: 'Continue' }],
          n: 2,
          stop: 'END',
          reasoningEffort: 'low',
          store: false,
        }),
      );
      expect(await terminal).toMatchObject({ type: 'response.completed' });
      expect(audit.mock.calls[0]?.[1]).toMatchObject({ url: '/v1/responses?session_id=fixture' });
      expect(lease.resolveDynamicModelForAccount).toHaveBeenCalledWith(
        'owner-account',
        'gemini-3.8-flash',
        'low',
        false,
      );
      expect(upstream.calls.at(-1)?.body.request.generationConfig).toMatchObject({
        candidateCount: 2,
        stopSequences: ['END'],
      });

      const badHeader = connect('?key=synthetic-owner-a', {
        authorization: 'Bearer synthetic-wrong',
      });
      const [unauthorized] = await once(badHeader, 'error');
      expect(unauthorized).toMatchObject({ message: 'Unexpected server response: 401' });

      const repeated = connect('?key=synthetic-owner-a&%6bey=synthetic-owner-a');
      const [invalid] = await once(repeated, 'error');
      expect(invalid).toMatchObject({ message: 'Unexpected server response: 400' });

      const headerOnly = connect('?key=synthetic-wrong&key=synthetic-wrong', a);
      await once(headerOnly, 'open');
    } finally {
      for (const socket of sockets) {
        socket.terminate();
      }
      detach();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each([true, false])(
    'rejects a foreign cursor at real WebSocket admission with explicit model=%s',
    async (includeModel) => {
      const { app, operations, gateway, lease } = await fixture();
      const created = await app.inject({
        method: 'POST',
        url: '/v1/responses',
        headers: a,
        payload: request,
      });
      const id = identity.parse(created.json()).id;
      const server = createServer();
      const detach = attachOpenAIResponsesWebSocketServer(server, {
        ...createResponsesWebSocketOperations(operations, gateway.openAIService),
        isAuthorized: () => true,
      });
      let socket: WebSocket | undefined;
      try {
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        if (!address || typeof address === 'string') {
          throw new Error('Expected loopback listener');
        }
        socket = new WebSocket(`ws://127.0.0.1:${address.port}/v1/responses`, { headers: b });
        const connected = socket;
        await new Promise<void>((resolve, reject) => {
          connected.once('open', resolve);
          connected.once('error', reject);
        });
        const rejected = new Promise<unknown>((resolve, reject) => {
          connected.once('message', (data) => resolve(JSON.parse(data.toString())));
          connected.once('error', reject);
        });
        connected.send(
          JSON.stringify({
            type: 'response.create',
            ...(includeModel ? request : { input: request.input }),
            previous_response_id: id,
          }),
        );
        expect(await rejected).toEqual({
          type: 'error',
          error: {
            message: 'Unknown or expired previous_response_id',
            type: 'invalid_request_error',
          },
        });
        expect(lease.getNextToken).toHaveBeenCalledTimes(1);
      } finally {
        if (socket && socket.readyState !== WebSocket.CLOSED) {
          const closed = new Promise<void>((resolve) => socket!.once('close', () => resolve()));
          socket.terminate();
          await closed;
        }
        detach();
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    },
  );
});
