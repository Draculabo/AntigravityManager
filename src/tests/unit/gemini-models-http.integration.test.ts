import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import { ProxyGuard } from '@/server/gateway/guards/proxy.guard';
import { GeminiController } from '@/server/gateway/modules/gemini/gemini.controller';
import { GeminiService } from '@/server/gateway/modules/gemini/gemini.service';
import { AnthropicController } from '@/server/gateway/modules/anthropic/anthropic.controller';
import { AnthropicService } from '@/server/gateway/modules/anthropic/anthropic.service';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';

vi.mock('@/modules/proxy-gateway/opencode-sync/opencode-credentials', () => ({
  openCodeCredentialService: { matches: () => false },
}));

const previous = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
const apps: NestFastifyApplication[] = [];
const headers = { authorization: 'Bearer synthetic-model-key' };

vi.setConfig({ testTimeout: 15_000 });

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  setServerConfig(previous);
});

async function createSurface(
  rawModels = ['gemini-3-flash', 'gemini-2.5-flash'],
  availability: ReturnType<AccountLeaseService['getModelDetailAvailability']> = 'available',
  hasModelEvidence = true,
  catalogDisplayName?: string,
) {
  const getAllRawQuotaModels = vi.fn(() => new Set(rawModels));
  const getAllCollectedModels = vi.fn(() => new Set(['gemini-3-flash']));
  @Module({
    controllers: [GeminiController, AnthropicController],
    providers: [
      ProxyGuard,
      { provide: GeminiService, useValue: {} },
      { provide: AnthropicService, useValue: {} },
      {
        provide: AccountLeaseService,
        useValue: {
          getAllRawQuotaModels,
          getAllCollectedModels,
          getModelDetailAvailability: () => availability,
          hasModelDirectoryEvidence: async () => hasModelEvidence,
          getModelDiscoveryCapabilities: () =>
            catalogDisplayName ? { display_name: catalogDisplayName } : {},
        },
      },
    ],
  })
  class ModelsHttpTestModule {}
  setServerConfig({
    ...DEFAULT_APP_CONFIG.proxy,
    api_key: 'synthetic-model-key',
    only_raw_quota_models: true,
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    ModelsHttpTestModule,
    new FastifyAdapter(),
    { logger: false },
  );
  apps.push(app);
  await app.init();
  return { app, getAllRawQuotaModels, getAllCollectedModels };
}

describe('Gemini model queries HTTP', () => {
  it('keeps the Anthropic list shape and publishes token limits on detail', async () => {
    const { app } = await createSurface();
    const list = await app.inject({ url: '/v1/models/claude', headers });
    const model = {
      type: 'model',
      id: 'gemini-3-flash',
      display_name: 'gemini-3-flash',
      created_at: '1970-01-01T00:00:00Z',
    };
    expect({ status: list.statusCode, body: list.json() }).toEqual({
      status: 200,
      body: { data: [model], first_id: model.id, has_more: false, last_id: model.id },
    });
    const get = await app.inject({ url: '/v1/models/claude/GEMINI-3-FLASH', headers });
    expect(get.statusCode).toBe(200);
    expect(get.json()).toMatchObject({
      ...model,
      display_name: 'Gemini 3 Flash',
      input_token_limit: 1_048_576,
      output_token_limit: 65_536,
    });
  });

  it.each([
    {
      availability: 'quota-exhausted',
      status: 502,
      type: 'rate_limit_error',
      code: 'no_quota_accounts',
    },
    { availability: 'no-accounts', status: 503, type: 'api_error', code: 'no_available_accounts' },
  ] as const)(
    'returns $status for a known Claude detail with $availability',
    async ({ availability, status, type, code }) => {
      const { app } = await createSurface(undefined, availability);
      const reply = await app.inject({ url: '/v1/models/claude/gemini-3-flash', headers });
      expect(reply.statusCode).toBe(status);
      expect(reply.json()).toMatchObject({ type: 'error', error: { type, code } });
    },
  );

  it.each(['/v1/models/claude', '/v1/models/claude/gemini-2.5-flash'])(
    'protects the Anthropic directory before catalog access: %s',
    async (url) => {
      const { app, getAllRawQuotaModels } = await createSurface();
      const reply = await app.inject({ url });
      expect(reply.statusCode).toBe(401);
      expect(getAllRawQuotaModels).not.toHaveBeenCalled();
    },
  );
  it('returns the complete raw model catalog with HTTP 200', async () => {
    const { app, getAllRawQuotaModels, getAllCollectedModels } = await createSurface();
    const reply = await app.inject({ url: '/v1beta/models', headers });
    expect({ status: reply.statusCode, body: reply.json() }).toEqual({
      status: 200,
      body: {
        models: [
          {
            name: 'models/gemini-3-flash',
            displayName: 'Gemini 3 Flash',
            description: '',
            inputTokenLimit: 1048576,
            outputTokenLimit: 65536,
            maxTokens: 1048576,
            maxOutputTokens: 65536,
            supportedGenerationMethods: ['generateContent', 'countTokens'],
            temperature: 1,
            topK: 64,
            topP: 0.95,
            version: '001',
          },
        ],
      },
    });
    expect(getAllRawQuotaModels).toHaveBeenCalledOnce();
    expect(getAllCollectedModels).not.toHaveBeenCalled();
  });

  it('prefers the account display name and returns the full list for pagination parameters', async () => {
    const { app } = await createSurface(
      ['gemini-3-flash', 'gemini-3-pro-image'],
      'available',
      true,
      'Display name from account',
    );
    const baseline = await app.inject({ url: '/v1beta/models', headers });
    const withPagination = await app.inject({
      url: '/v1beta/models?pageSize=1&pageToken=invalid',
      headers,
    });
    const fullList = baseline.json();
    expect(fullList.models).toHaveLength(2);
    expect(fullList.models[0].displayName).toBe('Display name from account');
    expect(withPagination.statusCode).toBe(200);
    expect(withPagination.json()).toEqual(fullList);
    expect(fullList).not.toHaveProperty('nextPageToken');
  });

  it.each(['gemini-3-flash', 'models%2Fgemini-3-flash', 'GEMINI-3-FLASH'])(
    'returns an existing model projection for %s',
    async (model) => {
      const { app } = await createSurface();
      const reply = await app.inject({ url: `/v1beta/models/${model}`, headers });
      expect({ status: reply.statusCode, body: reply.json() }).toEqual({
        status: 200,
        body: {
          name: 'models/gemini-3-flash',
          displayName: 'Gemini 3 Flash',
          description: '',
          inputTokenLimit: 1048576,
          outputTokenLimit: 65536,
          maxTokens: 1048576,
          maxOutputTokens: 65536,
          supportedGenerationMethods: ['generateContent', 'countTokens'],
          temperature: 1,
          topK: 64,
          topP: 0.95,
          version: '001',
        },
      });
    },
  );

  it('returns built-in Gemini detail before the account directory is synced', async () => {
    const { app } = await createSurface(undefined, 'no-accounts', false);
    const reply = await app.inject({ url: '/v1beta/models/gemini-3-flash', headers });
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({ name: 'models/gemini-3-flash', maxOutputTokens: 65_536 });
  });

  it.each([
    {
      availability: 'no-accounts',
      code: 503,
      status: 'UNAVAILABLE',
      diagnostic: 'no_available_accounts',
    },
    {
      availability: 'quota-exhausted',
      code: 502,
      status: 'UPSTREAM_ERROR',
      diagnostic: 'no_quota_accounts',
    },
  ] as const)(
    'returns Gemini $status and $diagnostic for a known model',
    async ({ availability, code, status, diagnostic }) => {
      const { app } = await createSurface(undefined, availability);
      const reply = await app.inject({ url: '/v1beta/models/gemini-3-flash', headers });
      expect(reply.statusCode).toBe(code);
      expect(reply.json()).toEqual({
        error: {
          code,
          status,
          message: expect.any(String),
          gateway_error: { error_code: diagnostic },
        },
      });
      const listing = await app.inject({ url: '/v1beta/models', headers });
      expect(listing.statusCode).toBe(200);
      expect(listing.json().models[0].name).toBe('models/gemini-3-flash');
    },
  );

  it('uses exact spelling first and refuses an ambiguous case-insensitive match', async () => {
    const { app } = await createSurface(['case-model', 'CASE-MODEL']);
    for (const id of ['case-model', 'CASE-MODEL']) {
      const reply = await app.inject({ url: `/v1beta/models/${id}`, headers });
      expect(reply.statusCode).toBe(200);
      expect(reply.json().name).toBe(`models/${id}`);
    }
    const ambiguous = await app.inject({ url: '/v1beta/models/Case-Model', headers });
    expect(ambiguous.statusCode).toBe(404);
  });

  it('returns a typed 404 for an unknown model', async () => {
    const { app } = await createSurface();
    const reply = await app.inject({ url: '/v1beta/models/unknown-model', headers });
    expect({ status: reply.statusCode, body: reply.json() }).toEqual({
      status: 404,
      body: {
        statusCode: 404,
        error: 'Not Found',
        message: "Model 'models/unknown-model' was not found",
      },
    });
  });

  describe.each(['/v1beta/models', '/v1beta/models/gemini-2.5-flash'])('%s', (url) => {
    it.each([undefined, 'Bearer wrong-key'])(
      'denies %s before reading the catalog',
      async (authorization) => {
        const { app, getAllRawQuotaModels, getAllCollectedModels } = await createSurface();
        const reply = await app.inject({ url, headers: authorization ? { authorization } : {} });
        expect({ status: reply.statusCode, body: reply.json() }).toEqual({
          status: 401,
          body: {
            error: {
              code: 401,
              message: 'API key validation failed',
              status: 'UNAUTHENTICATED',
            },
          },
        });
        expect(getAllRawQuotaModels).not.toHaveBeenCalled();
        expect(getAllCollectedModels).not.toHaveBeenCalled();
      },
    );

    it('retains framework handling for catalog failures', async () => {
      const { app, getAllRawQuotaModels } = await createSurface();
      getAllRawQuotaModels.mockImplementationOnce(() => {
        throw new Error('Catalog failed');
      });
      const reply = await app.inject({ url, headers });
      expect({ status: reply.statusCode, body: reply.json() }).toEqual({
        status: 500,
        body: { statusCode: 500, message: 'Internal server error' },
      });
    });
  });
});
