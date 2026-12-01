// @vitest-environment node

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { inferProtocol } from '@/modules/proxy-gateway/audit/traffic-audit-http-metadata';
import { classifyHttpTraffic } from '@/modules/proxy-gateway/audit/traffic-classifier';
import { createFastifyAdapter } from '@/server/main';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import { ProxyGuard } from '@/server/gateway/guards/proxy.guard';
import { OpenAIModelsController } from '@/server/gateway/modules/openai/openai-models.controller';
import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import { OpenAIService } from '@/server/gateway/modules/openai/openai.service';
import { OpenAIResponsesSessionService } from '@/server/gateway/modules/openai/responses/openai-responses-session.service';
import { OpenAIResponsesStoreController } from '@/server/gateway/modules/openai/responses/openai-responses-store.controller';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';
import type {
  AccountLeaseAccountStore,
  AccountLeaseUpstream,
} from '@/server/gateway/modules/account-lease/interfaces/account-lease-adapters';
import { createAccount } from './proxy-real-path.harness';

vi.mock('@/modules/proxy-gateway/opencode-sync/opencode-credentials', () => ({
  openCodeCredentialService: { matches: () => false },
}));

const previous = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
const apps: NestFastifyApplication[] = [];
const headers = { authorization: 'Bearer synthetic-model-key' };

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  setServerConfig(previous);
});

async function createSurface(
  discovery?: AccountLeaseService['getModelDiscoveryCapabilities'],
  availability: ReturnType<AccountLeaseService['getModelDetailAvailability']> = 'available',
  lease?: AccountLeaseService,
) {
  const rawModels = ['gemini-3-flash', 'claude-sonnet-4-6'];
  @Module({
    controllers: [OpenAIModelsController, OpenAIResponsesStoreController],
    providers: [
      ProxyGuard,
      OpenAIOperations,
      { provide: OpenAIService, useValue: {} },
      { provide: OpenAIResponsesSessionService, useValue: new OpenAIResponsesSessionService({}) },
      {
        provide: AccountLeaseService,
        useValue: lease ?? {
          getAllRawQuotaModels: vi.fn(() => new Set(rawModels)),
          getAllCollectedModels: vi.fn(() => new Set(rawModels)),
          getModelDiscoveryCapabilities: discovery,
          getModelDetailAvailability: vi.fn(() => availability),
        },
      },
    ],
  })
  class OpenAIModelsHttpTestModule {}
  setServerConfig({
    ...DEFAULT_APP_CONFIG.proxy,
    api_key: 'synthetic-model-key',
    only_raw_quota_models: true,
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    OpenAIModelsHttpTestModule,
    createFastifyAdapter(),
    { logger: false },
  );
  apps.push(app);
  await app.init();
  return app;
}

/**
 * Exercise the model metadata through the HTTP serialization boundary.
 */
describe('OpenAI model queries HTTP', () => {
  it('serves model discovery alongside stored Responses on the gateway HTTP listener', async () => {
    const app = await createSurface();
    await app.listen(0, '127.0.0.1');
    const baseUrl = await app.getUrl();
    const [list, alias, unversioned, unauthorized, missingResponse] = await Promise.all([
      fetch(`${baseUrl}/v1/models`, { headers }),
      fetch(`${baseUrl}/v1/responses/models`, { headers }),
      fetch(`${baseUrl}/responses/models`, { headers }),
      fetch(`${baseUrl}/responses/models`),
      fetch(`${baseUrl}/v1/responses/resp_missing`, { headers }),
    ]);
    const [listBody, aliasBody, unversionedBody, unauthorizedBody, missingBody] = await Promise.all(
      [list.json(), alias.json(), unversioned.json(), unauthorized.json(), missingResponse.json()],
    );

    expect(list.status).toBe(200);
    expect({ status: alias.status, body: aliasBody }).toEqual({ status: 200, body: listBody });
    expect({ status: unversioned.status, body: unversionedBody }).toEqual({
      status: 200,
      body: listBody,
    });
    expect(unauthorized.status).toBe(401);
    expect(unauthorizedBody).toMatchObject({ error: { code: 'invalid_api_key' } });
    expect(missingResponse.status).toBe(404);
    expect(missingBody).toMatchObject({ error: { code: 'response_not_found' } });
  });

  it.each([
    ['/responses/models', '/v1/models'],
    ['/responses/models/gemini-3-flash', '/v1/models/gemini-3-flash'],
  ])('accepts query credentials on %s with header precedence', async (path, canonicalPath) => {
    const app = await createSurface();
    const query = '?k%65y=synthetic-model-key';
    const [primary, queryKey, wrongHeader, validHeader, duplicate, versioned] = await Promise.all([
      app.inject({ url: canonicalPath, headers }),
      app.inject({ url: path + query }),
      app.inject({ url: path + query, headers: { authorization: 'Bearer incorrect' } }),
      app.inject({ url: path + '?key=incorrect', headers }),
      app.inject({ url: path + query + '&key=duplicate' }),
      app.inject({ url: '/v1' + path + query }),
    ]);

    expect(primary.statusCode).toBe(200);
    expect({ status: queryKey.statusCode, body: queryKey.json() }).toEqual({
      status: 200,
      body: primary.json(),
    });
    expect(validHeader.statusCode).toBe(200);
    expect(wrongHeader.statusCode).toBe(401);
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.json()).toMatchObject({
      error: { type: 'invalid_request_error', param: 'key' },
    });
    expect(versioned.statusCode).toBe(401);
    expect(inferProtocol(path + query)).toBe('openai-responses');
    expect(classifyHttpTraffic('GET', path)).toBe('auxiliary');
  });

  it('serializes the listing metadata for every served model', async () => {
    const app = await createSurface();
    const reply = await app.inject({ url: '/v1/models', headers });

    expect({ status: reply.statusCode, body: reply.json() }).toEqual({
      status: 200,
      body: {
        object: 'list',
        data: [
          {
            id: 'claude-sonnet-4-6',
            object: 'model',
            created: 1770652800,
            owned_by: 'antigravity',
            context_length: 200000,
            max_context_length: 200000,
            max_input_tokens: 200000,
            input_token_limit: 200000,
            max_model_len: 200000,
            max_tokens: 200000,
            max_completion_tokens: 64000,
            max_output_tokens: 64000,
            output_token_limit: 64000,
          },
          {
            id: 'gemini-3-flash',
            object: 'model',
            created: 1770652800,
            owned_by: 'antigravity',
            context_length: 1048576,
            max_context_length: 1048576,
            max_input_tokens: 1048576,
            input_token_limit: 1048576,
            max_model_len: 1048576,
            max_tokens: 1048576,
            max_completion_tokens: 65536,
            max_output_tokens: 65536,
            output_token_limit: 65536,
          },
        ],
      },
    });
  });

  it('serializes the same entry for a single model', async () => {
    const app = await createSurface();
    const listed = await app.inject({ url: '/v1/models', headers });
    const expected = listed
      .json<{ data: Array<{ id: string }> }>()
      .data.find((entry) => entry.id === 'gemini-3-flash');

    const reply = await app.inject({ url: '/v1/models/gemini-3-flash', headers });

    expect({ status: reply.statusCode, body: reply.json() }).toEqual({
      status: 200,
      body: expected,
    });
  });

  it('publishes the provider limits and optional metadata in both model responses', async () => {
    const app = await createSurface((id) =>
      id === 'claude-sonnet-4-6-thinking'
        ? {
            max_input_tokens: 250_000,
            max_output_tokens: 70_000,
            display_name: 'Provider label',
            thinking_budget: -1,
            recommended: false,
            supported_mime_types: { 'image/png': true, 'video/mp4': false },
          }
        : {},
    );
    const list = await app.inject({ url: '/v1/models', headers });
    expect(list.statusCode).toBe(200);
    const detail = await app.inject({ url: '/v1/models/claude-sonnet-4-6', headers });
    expect(detail.statusCode).toBe(200);
    expect(list.json().data).toContainEqual(detail.json());
    expect(detail.json()).toMatchObject({
      context_length: 250_000,
      max_input_tokens: 250_000,
      input_token_limit: 250_000,
      max_completion_tokens: 70_000,
      max_output_tokens: 70_000,
      output_token_limit: 70_000,
      display_name: 'Provider label',
      thinking_budget: -1,
      recommended: false,
      supported_mime_types: { 'image/png': true, 'video/mp4': false },
      capability_source: 'provider-catalog',
    });
  });

  it('returns 503 only for a catalog model that has no admitted account', async () => {
    const app = await createSurface(undefined, 'no-accounts');
    const list = await app.inject({ url: '/v1/models', headers });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toContainEqual(expect.objectContaining({ id: 'gemini-3-flash' }));

    const detail = await app.inject({ url: '/v1/models/gemini-3-flash', headers });
    expect(detail.statusCode).toBe(503);
    expect(detail.json()).toEqual({
      error: {
        code: 'no_available_accounts',
        message: "No available accounts for model 'gemini-3-flash'.",
        param: null,
        type: 'api_error',
      },
    });

    const missing = await app.inject({ url: '/v1/models/unknown-model', headers });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('model_not_found');
  });

  it.each(['/v1/model', '/v1/models'])('reports exhausted quota on %s', async (path) => {
    const app = await createSurface(undefined, 'quota-exhausted');
    const response = await app.inject({ url: `${path}/gemini-3-flash`, headers });
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      error: { code: 'no_quota_accounts', param: null, type: 'rate_limit_error' },
    });
    const unknown = await app.inject({ url: `${path}/unknown-model`, headers });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('model_not_found');
  });

  it('returns identical model metadata from every detail route on the gateway HTTP listener', async () => {
    const app = await createSurface();
    await app.listen(0, '127.0.0.1');
    const baseUrl = await app.getUrl();
    const detailUrl = `${baseUrl}/responses/models/gemini-3-flash`;
    const [primary, singular, responses, unversioned, unauthorized] = await Promise.all([
      fetch(`${baseUrl}/v1/models/gemini-3-flash`, { headers }),
      fetch(`${baseUrl}/v1/model/models%2FGEMINI-3-FLASH`, { headers }),
      fetch(`${baseUrl}/v1/responses/models/gemini-3-flash`, { headers }),
      fetch(detailUrl, { headers }),
      fetch(detailUrl),
    ]);
    const [primaryBody, singularBody, responsesBody, unversionedBody, unauthorizedBody] =
      await Promise.all([
        primary.json(),
        singular.json(),
        responses.json(),
        unversioned.json(),
        unauthorized.json(),
      ]);

    expect(primary.status).toBe(200);
    expect({ status: singular.status, body: singularBody }).toEqual({
      status: 200,
      body: primaryBody,
    });
    expect({ status: responses.status, body: responsesBody }).toEqual({
      status: 200,
      body: primaryBody,
    });
    expect({ status: unversioned.status, body: unversionedBody }).toEqual({
      status: 200,
      body: primaryBody,
    });
    expect(unauthorized.status).toBe(401);
    expect(unauthorizedBody).toMatchObject({ error: { code: 'invalid_api_key' } });
    expect((await app.inject({ url: '/v1/model', headers })).statusCode).toBe(404);
    const missing = await app.inject({ url: '/responses/models/unknown-model', headers });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('model_not_found');
    const unregistered = await app.inject({
      url: '/responses/models/gemini-3-flash/extra?key=one&key=two',
    });
    expect(unregistered.statusCode).toBe(404);
  });

  it('checks cached quota through the account lease service on every detail route', async () => {
    const model = 'gemini-3.7-flash-low';
    const accounts = [0, 10].map((percentage) => ({
      ...createAccount(`model-account-${percentage}`),
      quota: { models: { [model]: { percentage, resetTime: '' } } },
    }));
    const store: AccountLeaseAccountStore = {
      getAccounts: vi.fn(async () => accounts),
      getAccount: vi.fn(),
      compareAndUpdateToken: vi.fn(),
      updateToken: vi.fn(),
      updateQuota: vi.fn(),
      mutateHealth: vi.fn(),
    };
    const upstream: AccountLeaseUpstream = {
      fetchQuota: vi.fn(),
      refreshAccessToken: vi.fn(),
      fetchProjectId: vi.fn(),
      normalizeRefreshedOAuthClientKey: vi.fn(),
    };
    const lease = new AccountLeaseService(store, upstream);
    const app = await createSurface(undefined, 'available', lease);
    await lease.loadAccounts();
    const get = (path: string) => app.inject({ url: `${path}/${model}`, headers });
    const detailPaths = ['/v1/model', '/v1/models', '/v1/responses/models', '/responses/models'];
    for (const path of detailPaths) {
      expect((await get(path)).statusCode).toBe(200);
    }
    lease.markAsForbidden('model-account-10');
    for (const path of detailPaths) {
      const exhausted = await get(path);
      expect(exhausted.statusCode).toBe(502);
      expect(exhausted.json().error.code).toBe('no_quota_accounts');
    }
    lease.markAsForbidden('model-account-0');
    for (const path of detailPaths) {
      const unavailable = await get(path);
      expect(unavailable.statusCode).toBe(503);
      expect(unavailable.json().error.code).toBe('no_available_accounts');
    }
    expect(upstream.fetchQuota).not.toHaveBeenCalled();
    expect(upstream.refreshAccessToken).not.toHaveBeenCalled();
  });
});
