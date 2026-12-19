import { AsyncLocalStorage } from 'node:async_hooks';
import { matchesModelPattern } from '../common/model-pattern';
import { Buffer } from 'node:buffer';
import {
  ForbiddenException,
  HttpException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { gatewayUserTokenAllowsAddress } from '@/shared/network/client-address';
import {
  getGatewayUserTokenStore,
  hasConfiguredGatewayUserTokens,
  type GatewayUserTokenAdmission,
  type GatewayUserTokenPolicy,
} from '@/modules/proxy-gateway/user-tokens/gateway-user-token.store';
import { buildAuthErrorBody, resolveAuthErrorSurface } from '../common/auth-error-envelope';
import { isGeminiGenerationPath } from '../common/gemini-generation-route';
import { OUTPUT_TOKEN_LIMIT_FIELDS } from '../common/output-token-limit';
import { unwrapGeminiGenerateRequest } from '../modules/gemini/gemini-generate-request';
import { openAIChatCandidateCount } from '../modules/openai/chat/openai-chat-generation-controls';
import type { RequestHeaders } from './api-key-auth.util';

export interface GatewayUserTokenEntry {
  headers: RequestHeaders;
  method?: string;
  url?: string;
}

type RouteAccess = 'read' | 'count' | 'generate';

interface GatewayUserTokenRequest {
  readonly policy: GatewayUserTokenPolicy;
  readonly admission?: GatewayUserTokenAdmission;
  pendingAttempts: number;
  result?: { failed: boolean };
}

interface AttemptUsage {
  inputTokens?: number;
  outputTokens?: number;
}

const requests = new WeakMap<object, GatewayUserTokenRequest>();
const requestTokenIds = new WeakMap<object, string>();
const context = new AsyncLocalStorage<GatewayUserTokenRequest>();
const logger = new Logger('GatewayUserTokens');
const DEFAULT_RESERVED_OUTPUT_TOKENS = 4_096;
const RESPONSES_GENERATION_ROUTE = /^\/(?:v1\/responses|responses(?:\/compact)?)$/u;

function gatewayRoutePath(url?: string): string {
  return (url?.split('?')[0] ?? '').replace(/\/$/u, '');
}

export function resolveGatewayUserTokenRoute(entry: GatewayUserTokenEntry): RouteAccess | null {
  const path = gatewayRoutePath(entry.url);
  if (entry.method === 'GET') {
    if (path === '/v1/quota') {
      return 'read';
    }
    if (
      /^\/responses\/models(?:\/[^/]+)?$/u.test(path) ||
      /^\/v1\/models(?:\/[^/]+|\/claude\/[^/]+)?$/u.test(path) ||
      /^\/v1\/model\/[^/]+$/u.test(path) ||
      /^\/v1beta\/models(?:\/[^/]+)?$/u.test(path) ||
      /^\/v1\/responses\/(?:models\/)?[^/]+$/u.test(path)
    ) {
      return 'read';
    }
  }
  if (entry.method === 'DELETE' && /^\/v1\/responses\/[^/]+$/u.test(path)) {
    return 'read';
  }
  if (entry.method === 'POST') {
    if (
      RESPONSES_GENERATION_ROUTE.test(path) ||
      /^\/v1\/(?:chat\/completions|completions|messages)$/u.test(path) ||
      isGeminiGenerationPath(path)
    ) {
      return 'generate';
    }
    if (
      path === '/v1/messages/count_tokens' ||
      /^\/v1beta\/models\/[^/:]+(?::countTokens|\/countTokens)$/u.test(path)
    ) {
      return 'count';
    }
  }
  return null;
}

export class GatewayUserTokenAdmissionError extends HttpException {
  constructor(
    entry: GatewayUserTokenEntry,
    readonly retryAfterSeconds: number | null,
  ) {
    const message = 'Gateway token limit reached';
    const surface = resolveAuthErrorSurface(entry);
    super(
      surface === 'gemini'
        ? { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message } }
        : surface === 'anthropic'
          ? { type: 'error', error: { type: 'rate_limit_error', message } }
          : {
              error: {
                code: 'rate_limit_exceeded',
                type: 'rate_limit_error',
                message,
                param: null,
              },
            },
      429,
    );
    this.message = message;
  }
}

export function authorizeGatewayUserToken(
  secret: string,
  clientAddress: string,
  entry: GatewayUserTokenEntry,
): GatewayUserTokenPolicy {
  const decision = runWithGatewayUserTokenStore(() =>
    getGatewayUserTokenStore().authenticate(secret),
  );
  if (decision.kind !== 'accepted') {
    throw new HttpException(
      buildAuthErrorBody(resolveAuthErrorSurface(entry), 'Gateway token is invalid or inactive'),
      401,
    );
  }
  if (
    !resolveGatewayUserTokenRoute(entry) ||
    entry.headers['x-antigravity-account-id'] !== undefined ||
    entry.headers['x-account-id'] !== undefined
  ) {
    throw new ForbiddenException('Gateway token cannot use this endpoint or account override');
  }
  if (
    decision.token.accountId &&
    gatewayRoutePath(entry.url) !== '/v1/quota' &&
    !/^\/v1beta\/models(?:\/|$)/u.test(gatewayRoutePath(entry.url))
  ) {
    throw new ForbiddenException(
      'Account-bound gateway tokens require a native Gemini model route',
    );
  }
  if (!gatewayUserTokenAllowsAddress(clientAddress, decision.token.allowedCidrs)) {
    throw new ForbiddenException('Gateway token cannot be used from this address');
  }
  return decision.token;
}

export function createGatewayUserTokenRequest(
  policy: GatewayUserTokenPolicy,
  entry: GatewayUserTokenEntry,
  body: unknown,
): GatewayUserTokenRequest {
  const access = resolveGatewayUserTokenRoute(entry);
  if (access !== 'generate' && access !== 'count') {
    return { policy, pendingAttempts: 0 };
  }
  const decision = runWithGatewayUserTokenStore(() =>
    getGatewayUserTokenStore().admit({
      tokenId: policy.id,
      credentialGeneration: policy.credentialGeneration,
      reserveTokens:
        access === 'generate' && policy.tokenBudget ? estimateGenerationTokens(body, entry.url) : 0,
    }),
  );
  if (decision.kind === 'accepted') {
    return { policy, admission: decision.admission, pendingAttempts: 0 };
  }
  if (decision.kind === 'rate-limit' || decision.kind === 'budget') {
    throw new GatewayUserTokenAdmissionError(entry, decision.retryAfterSeconds);
  }
  throw new HttpException(
    buildAuthErrorBody(resolveAuthErrorSurface(entry), 'Gateway token is invalid or inactive'),
    401,
  );
}

export function bindGatewayUserTokenRequest(request: object, state: GatewayUserTokenRequest): void {
  requests.set(request, state);
}

export function bindGatewayUserTokenId(request: object, tokenId: string): void {
  requestTokenIds.set(request, tokenId);
}

export function gatewayUserTokenIdForRequest(request: object): string | undefined {
  return requestTokenIds.get(request);
}

export function runWithGatewayUserTokenHttpRequest<T>(request: object, work: () => T): T {
  const state = requests.get(request);
  return state ? runWithGatewayUserTokenRequest(state, work) : work();
}

export function runWithGatewayUserTokenRequest<T>(
  state: GatewayUserTokenRequest,
  work: () => T,
): T {
  return context.run(state, work);
}

export function hasGatewayUserTokenContext(): boolean {
  return context.getStore() !== undefined;
}

export function currentGatewayUserTokenId(): string | undefined {
  return context.getStore()?.policy.id;
}

export function currentGatewayUserTokenAccountId(): string | undefined {
  return context.getStore()?.policy.accountId;
}

function permitsPublicModel(model: string | undefined) {
  const policy = context.getStore()?.policy;
  if (!policy || (!policy.models && !policy.modelRules)) {
    return true;
  }
  if (!model || (policy.models && !policy.models.includes(model))) {
    return false;
  }
  const rules = policy.modelRules;
  return (
    !rules ||
    (!rules.deny.some((p) => matchesModelPattern(p, model)) &&
      (!rules.allow.length || rules.allow.some((p) => matchesModelPattern(p, model))))
  );
}

export function assertGatewayUserTokenTarget(model: string | undefined) {
  const rules = context.getStore()?.policy.modelRules;
  if (
    rules &&
    model &&
    rules.deny.some((pattern) => matchesModelPattern(pattern, model.replace(/^models\//i, '')))
  ) {
    throw new ForbiddenException('Gateway token cannot use this model');
  }
}

export function filterGatewayUserTokenModels<T>(
  models: readonly T[],
  readId: (item: T) => string,
): T[] {
  return models.filter((model) => permitsPublicModel(readId(model)));
}

export function assertGatewayUserTokenModel(model: string | undefined): void {
  if (!permitsPublicModel(model)) {
    throw new ForbiddenException('Gateway token cannot use this model');
  }
}

export function startGatewayUserTokenAttempt(): ((usage: AttemptUsage) => void) | undefined {
  const state = context.getStore();
  if (!state) {
    return undefined;
  }
  const admission = state.admission;
  if (!admission || state.result) {
    throw new ForbiddenException('Gateway token has no active generation request');
  }
  const store = runWithGatewayUserTokenStore(getGatewayUserTokenStore);
  runWithGatewayUserTokenStore(() => store.markUpstreamStarted(admission));
  state.pendingAttempts++;
  return (usage) => {
    try {
      store.recordAttempt(admission, usage);
    } catch {
      logger.error('Could not record gateway token usage');
    } finally {
      state.pendingAttempts--;
      settleIfReady(state);
    }
  };
}

export function finishGatewayUserTokenRequest(
  state: GatewayUserTokenRequest,
  failed: boolean,
): void {
  if (state.result) {
    return;
  }
  state.result = { failed };
  settleIfReady(state);
}

function settleIfReady(state: GatewayUserTokenRequest): void {
  if (!state.admission || !state.result || state.pendingAttempts !== 0) {
    return;
  }
  try {
    getGatewayUserTokenStore().finish(state.admission, state.result);
  } catch {
    logger.error('Could not settle gateway token usage');
  }
}

export function gatewayUserTokensRequireAuthentication(): boolean {
  return runWithGatewayUserTokenStore(hasConfiguredGatewayUserTokens);
}

function runWithGatewayUserTokenStore<T>(work: () => T): T {
  try {
    return work();
  } catch {
    logger.error('Gateway token storage is unavailable');
    throw new ServiceUnavailableException('Gateway token storage is unavailable');
  }
}

function estimateGenerationTokens(body: unknown, url?: string): number {
  const path = gatewayRoutePath(url);
  const request = isGeminiGenerationPath(path) ? unwrapGeminiGenerateRequest(body) : body;
  const content = JSON.stringify(body) ?? '';
  const inputTokens = Math.ceil(Buffer.byteLength(content, 'utf8') / 4);
  const outputTokens = readOutputTokenLimit(request) ?? DEFAULT_RESERVED_OUTPUT_TOKENS;
  if (
    (path === '/v1/chat/completions' || RESPONSES_GENERATION_ROUTE.test(path)) &&
    typeof body === 'object' &&
    body
  ) {
    const count = openAIChatCandidateCount.safeParse(Reflect.get(body, 'n'));
    if (count.success) {
      return inputTokens + outputTokens * count.data;
    }
  }
  return inputTokens + outputTokens;
}

function readOutputTokenLimit(body: unknown): number | undefined {
  if (typeof body !== 'object' || body === null) {
    return undefined;
  }
  for (const key of OUTPUT_TOKEN_LIMIT_FIELDS) {
    const value: unknown = Reflect.get(body, key);
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
      return Math.min(value, 1_000_000);
    }
  }
  const config: unknown = Reflect.get(body, 'generationConfig');
  if (typeof config === 'object' && config !== null) {
    const value: unknown = Reflect.get(config, 'maxOutputTokens');
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
      return Math.min(value, 1_000_000);
    }
  }
  return undefined;
}
