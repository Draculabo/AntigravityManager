import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { rewriteCodingToolUrl } from './gateway/common/coding-tool-ingress';
import fastifyMultipart from '@fastify/multipart';
import { AppModule } from './app.module';
import { logger } from '../shared/logging/logger';
import { AccountLeaseService } from './gateway/modules/account-lease/account-lease.service';
import { GeminiClient } from './gateway/modules/gemini/gemini-client.service';
import { proxyModelAvailabilityStore } from '@/server/gateway/shared/services/model-availability.service';
import { OpenAIOperations } from './gateway/modules/openai/openai-operations.service';
import { ProxyService } from './gateway/proxy.service';
import { DEFAULT_MAX_FILE_BYTES } from './gateway/modules/files/file-store.types';
import { attachOpenAIResponsesWebSocketServer } from './gateway/modules/openai/responses/openai-responses-websocket.server';
import { createResponsesWebSocketOperations } from '@/server/gateway/modules/openai/responses/openai-responses-websocket.operations';
import { ProxyGuard } from './gateway/guards/proxy.guard';
import { hasConfiguredApiKey } from '@/shared/security/api-key';
import { MAX_IMAGE_GENERATION_BODY_BYTES } from '@/server/gateway/modules/openai/media/image-input-validation';
import { evaluateClientAddress } from '@/shared/network/client-address';
import {
  DEFAULT_PROXY_JSON_BODY_LIMIT_BYTES,
  isModelPayloadRoute,
} from './gateway/proxy.constants';
import { registerTrafficAuditHttpHooks } from '@/modules/proxy-gateway/audit/traffic-audit-context';
import { ResponsesWebSocketAudit } from '@/modules/proxy-gateway/audit/responses-websocket-audit';
import { registerGzipJsonIngress } from '@/server/gateway/common/gzip-json-ingress';
import { registerHttpQueryCredentialIngress } from '@/server/gateway/guards/http-query-credential-ingress';
import { trafficAuditService } from '@/modules/proxy-gateway/audit/traffic-audit.service';
import { thoughtStoreService } from '@/modules/proxy-gateway/thought-store/thought-store.service';

import { ProxyConfig } from '@/modules/config/types';
import { setServerConfig } from './server-config';
import { isEqual } from 'lodash-es';

let app: NestFastifyApplication | null = null;
let currentPort: number = 0;
let currentListenAddress = '';
let startupConfig: ProxyConfig | null = null;
let detachResponsesWebSocketServer: (() => void) | null = null;

export type NestServerStartResult =
  | {
      success: true;
      port: number;
      base_url: string;
      listen_address?: string;
    }
  | {
      success: false;
      reason: 'address-in-use' | 'unknown';
      port: number;
      message: string;
    };

interface RawMediaBodyParserHost {
  addContentTypeParser: (
    matcher: RegExp,
    options: { bodyLimit: number; parseAs: 'buffer' },
    handler: (request: unknown, body: Buffer, done: (error: null, body: Buffer) => void) => void,
  ) => void;
}

interface RouteLimitHost {
  addHook: (
    name: 'onRoute',
    handler: (options: { bodyLimit?: number; method: string | string[]; url: string }) => void,
  ) => void;
}

function isIpv6UnavailableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
  return code === 'EAFNOSUPPORT' || code === 'ENOPROTOOPT' || code === 'EPROTONOSUPPORT';
}

export function registerImageGenerationBodyLimit(instance: RouteLimitHost): void {
  instance.addHook('onRoute', (options) => {
    const methods = Array.isArray(options.method) ? options.method : [options.method];
    if (methods.includes('POST') && options.url === '/v1/images/generations') {
      options.bodyLimit = MAX_IMAGE_GENERATION_BODY_BYTES;
    }
  });
}

export function registerModelRouteBodyLimits(instance: RouteLimitHost): void {
  instance.addHook('onRoute', (options) => {
    const methods = Array.isArray(options.method) ? options.method : [options.method];
    if (methods.includes('POST') && isModelPayloadRoute(options.url)) {
      options.bodyLimit = DEFAULT_PROXY_JSON_BODY_LIMIT_BYTES;
    }
  });
}

/**
 * Lets `POST /upload/v1beta/files` accept Google's simple media form, where the
 * whole request body is the file and `Content-Type` names its type.
 *
 * Registered for media families only, and with its own body limit rather than
 * the server's: `application/json` and `multipart/form-data` already have
 * exact-match parsers, Fastify prefers an exact match over a matcher, so every
 * existing route keeps both its parser and its current ceiling.
 */
function registerRawMediaBodyParser(instance: RawMediaBodyParserHost): void {
  instance.addContentTypeParser(
    /^(?:application|audio|font|image|model|text|video)\//u,
    { bodyLimit: DEFAULT_MAX_FILE_BYTES + 1024 * 1024, parseAs: 'buffer' },
    (_request, body, done) => {
      done(null, body);
    },
  );
}

function isAddressInUseError(error: unknown): boolean {
  if ((typeof error !== 'object' && typeof error !== 'function') || error === null) {
    return false;
  }

  return Reflect.get(error, 'code') === 'EADDRINUSE';
}

async function cleanupFailedServerStart() {
  if (!app) {
    return;
  }

  try {
    detachResponsesWebSocketServer?.();
    detachResponsesWebSocketServer = null;
    await app.close();
  } catch (closeError) {
    logger.warn('Failed to clean up NestJS server after startup failure', closeError);
  } finally {
    app = null;
    currentPort = 0;
    currentListenAddress = '';
    startupConfig = null;
  }
}

export function createFastifyAdapter(): FastifyAdapter {
  const adapter = new FastifyAdapter({ rewriteUrl: rewriteCodingToolUrl });
  registerHttpQueryCredentialIngress(adapter.getInstance());
  registerImageGenerationBodyLimit(adapter.getInstance());
  registerModelRouteBodyLimits(adapter.getInstance());
  registerGzipJsonIngress(adapter.getInstance());
  return adapter;
}

export async function bootstrapNestServer(config: ProxyConfig): Promise<NestServerStartResult> {
  const port = config.port || 8045;
  if (app) {
    logger.shareable('info', 'NestJS server already running.');
    return {
      success: true,
      port: currentPort,
      base_url: `http://localhost:${currentPort}`,
      listen_address: currentListenAddress || 'unknown',
    };
  }

  setServerConfig(config);

  try {
    const fastifyAdapter = createFastifyAdapter();
    registerTrafficAuditHttpHooks(fastifyAdapter.getInstance());
    app = await NestFactory.create<NestFastifyApplication>(AppModule, fastifyAdapter, {
      logger: ['error', 'warn', 'log'],
    });

    await app.register(fastifyMultipart, {
      limits: {
        files: 16,
        fileSize: 100 * 1024 * 1024,
        fields: 32,
      },
    });
    registerRawMediaBodyParser(fastifyAdapter.getInstance() as RawMediaBodyParserHost);

    if (hasConfiguredApiKey(config.api_key)) {
      app.enableCors();
    }

    let listenAddress = config.network.lan_access ? '::' : '127.0.0.1';
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onRequest', (request, reply, done) => {
        const decision = evaluateClientAddress(
          request.socket.remoteAddress ?? request.ip,
          request.headers,
          config.network,
        );
        if (!decision.allowed) {
          reply.code(403).send({
            error: {
              code: 'ip_address_rejected',
              message: 'Request source is not allowed',
              type: 'invalid_request_error',
            },
          });
          return;
        }
        done();
      });
    if (config.network.lan_access) {
      try {
        await app.listen({ port, host: '::', ipv6Only: false });
      } catch (error) {
        if (!isIpv6UnavailableError(error)) {
          throw error;
        }
        listenAddress = '0.0.0.0';
        await app.listen(port, listenAddress);
      }
    } else {
      await app.listen(port, listenAddress);
    }
    const openAIOperations = app.get(OpenAIOperations);
    const proxyService = app.get(ProxyService);
    const guard = new ProxyGuard();
    detachResponsesWebSocketServer = attachOpenAIResponsesWebSocketServer(app.getHttpServer(), {
      createAudit: (payload, context) => new ResponsesWebSocketAudit(payload, context),
      ...createResponsesWebSocketOperations(openAIOperations, proxyService),
      resolveUserToken: (request) => guard.authorizeWebSocket(request),
      isAuthorized: (request) => {
        try {
          guard.authorizeWebSocket(request);
          return true;
        } catch {
          return false;
        }
      },
    });
    currentPort = port;
    currentListenAddress = listenAddress;
    startupConfig = structuredClone(config);
    logger.shareable('info', `NestJS Proxy Server running on http://localhost:${port}`);
    return {
      success: true,
      port,
      base_url: `http://localhost:${port}`,
      listen_address: listenAddress,
    };
  } catch (error) {
    await cleanupFailedServerStart();

    if (isAddressInUseError(error)) {
      const message = `Port ${port} is already in use`;
      logger.shareable('warn', `NestJS Proxy Server could not start: ${message} (EADDRINUSE)`);
      return {
        success: false,
        reason: 'address-in-use',
        port,
        message,
      };
    }

    logger.error('Failed to start NestJS server', error);
    return {
      success: false,
      reason: 'unknown',
      port,
      message: error instanceof Error ? error.message : 'Failed to start NestJS server',
    };
  }
}

export async function stopNestServer(): Promise<boolean> {
  if (app) {
    try {
      detachResponsesWebSocketServer?.();
      detachResponsesWebSocketServer = null;
      let closeFailure: unknown;
      try {
        await app.close();
      } catch (error) {
        closeFailure = error;
      }
      const storeResults = await Promise.allSettled([
        trafficAuditService.close(),
        thoughtStoreService.close(),
      ]);
      const failures = storeResults.flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : [],
      );
      if (closeFailure !== undefined) {
        failures.unshift(closeFailure);
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, 'Gateway diagnostic stores did not close');
      }
      app = null;
      currentPort = 0;
      currentListenAddress = '';
      startupConfig = null;
      logger.shareable('info', 'NestJS server stopped.');
      return true;
    } catch (e) {
      logger.error('Failed to stop NestJS server', e);
      return false;
    }
  }
  return true;
}

/** Local readiness requires a listening gateway and a currently admissible model. */
export function gatewayReadiness(): 'ready' | 'gateway-stopped' | 'no-models' {
  if (!app?.getHttpAdapter().getInstance().server.listening) {
    return 'gateway-stopped';
  }
  const lease = app.get(AccountLeaseService);
  for (const model of lease.getAvailableAdaptiveModels()) {
    if (lease.getModelDetailAvailability(model, true) === 'available') {
      return 'ready';
    }
  }
  return 'no-models';
}

export function isNestServerRunning(): boolean {
  return app !== null;
}

/** Listener hooks and constructor-owned limits keep their startup values until an explicit restart. */
export function getNestServerRestartFields(config: ProxyConfig): string[] {
  if (!app || !startupConfig) {
    return [];
  }
  const fields: string[] = [];
  if (startupConfig.port !== config.port) {
    fields.push('proxy.port');
  }
  for (const key of Object.keys(config.network)) {
    if (!isEqual(Reflect.get(startupConfig.network, key), Reflect.get(config.network, key))) {
      fields.push(`proxy.network.${key}`);
    }
  }
  if (
    startupConfig.image_scheduler.per_account_concurrency !==
    config.image_scheduler.per_account_concurrency
  ) {
    fields.push('proxy.image_scheduler.per_account_concurrency');
  }
  if (hasConfiguredApiKey(startupConfig.api_key) !== hasConfiguredApiKey(config.api_key)) {
    fields.push('proxy.api_key');
  }
  return fields;
}

export async function reloadNestServerAccountLeaseCache(
  reason?: 'validation-recovery',
): Promise<boolean> {
  if (!app) {
    return false;
  }

  const accountLeaseService = app.get(AccountLeaseService);
  await accountLeaseService.reloadAllAccountsOrThrow(reason);
  return true;
}

export function quarantineNestServerAccountLeaseAccount(accountId: string): void {
  if (app) {
    app.get(AccountLeaseService).quarantineAccountInMemory(accountId);
  }
}

export function getNestServerAccountMemoryQuarantineGeneration(accountId: string): number {
  return app?.get(AccountLeaseService).getMemoryQuarantineGeneration(accountId) ?? 0;
}

export function clearNestServerAccountMemoryQuarantine(
  accountId: string,
  generation: number,
): boolean {
  if (app) {
    return app.get(AccountLeaseService).clearMemoryQuarantine(accountId, generation);
  }
  return true;
}

export function evictNestServerAccountLeaseAccount(
  accountId: string,
  context?: Parameters<AccountLeaseService['evictAccount']>[1],
): boolean {
  if (!app) {
    return false;
  }

  return app.get(AccountLeaseService).evictAccount(accountId, context);
}

export function replaceNestServerAccountLeaseToken(
  account: Parameters<AccountLeaseService['replaceAccountToken']>[0],
): void {
  app?.get(AccountLeaseService).replaceAccountToken(account);
}

export function updateNestServerAccountRouting(
  account: Parameters<AccountLeaseService['updateAccountRouting']>[0],
): void {
  app?.get(AccountLeaseService).updateAccountRouting(account);
}

/** The availability store outlives the running gateway and also needs cleanup while stopped. */
export function forgetDeletedNestServerAccount(accountId: string): void {
  if (app) {
    const failures: unknown[] = [];
    try {
      app.get(GeminiClient).forgetDeletedAccount(accountId);
    } catch (error) {
      failures.push(error);
    }
    try {
      app.get(AccountLeaseService).forgetDeletedAccount(accountId);
    } catch (error) {
      failures.push(error);
    }
    if (failures.length === 1) {
      throw failures[0];
    }
    if (failures.length > 1) {
      throw new AggregateError(failures, 'Deleted account runtime cleanup failed', {
        cause: failures[0],
      });
    }
  } else {
    proxyModelAvailabilityStore.clearAccountOrThrow(accountId);
  }
}

export function updateNestServerAccountLeaseOAuthHealth(
  accountId: string,
  oauthHealth: Parameters<AccountLeaseService['updateAccountOAuthHealth']>[1],
  context?: Parameters<AccountLeaseService['updateAccountOAuthHealth']>[2],
): boolean {
  if (!app) {
    return false;
  }

  return app.get(AccountLeaseService).updateAccountOAuthHealth(accountId, oauthHealth, context);
}

export async function getNestServerStatus(): Promise<{
  running: boolean;
  port: number;
  base_url: string;
  active_accounts: number;
  listen_address?: string;
}> {
  const running = isNestServerRunning();
  let activeAccounts = 0;

  if (app) {
    try {
      const accountLeaseService = app.get(AccountLeaseService);
      activeAccounts = accountLeaseService.getAccountCount();
    } catch {
      // AccountLeaseService might not be available
    }
  }

  return {
    running,
    port: currentPort,
    base_url: running ? `http://localhost:${currentPort}` : '',
    active_accounts: activeAccounts,
    listen_address: running ? currentListenAddress : '',
  };
}
