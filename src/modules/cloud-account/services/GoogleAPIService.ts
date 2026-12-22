import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import axios, { type AxiosProxyConfig, type AxiosRequestConfig } from 'axios';
import { ConfigManager } from '@/modules/config/ipc/manager';
import {
  assertValidUpstreamProxyConfig,
  UpstreamProxyConfigurationError,
} from '@/modules/config/upstream-proxy.schema';
import {
  buildHubUserAgent,
  buildUserAgent,
  FALLBACK_VERSION,
  resolveHubClientVersion,
  resolveLocalInstalledVersion,
} from '@/server/gateway/common/utils/request-user-agent';
import { isObjectLike, isString } from 'lodash-es';
import { logger } from '@/shared/logging/logger';
import {
  type OAuthClientDescriptor,
  OAuthClientRegistryService,
} from './OAuthClientRegistryService';
import { GOOGLE_OAUTH_SCOPE } from '@/shared/auth/googleOAuthScopes';
import { GoogleApiDiagnosticError, upstreamClassification } from './operation-cause';
import type {
  CauseClassification,
  HttpResponseEvidence,
} from '@/shared/observability/operationDiagnostic';
import { readHttpResponseEvidence } from './google-http-evidence';
import { createUpstreamProxyAgent } from '@/modules/config/upstream-proxy-agent';
import {
  classifyForbiddenUpstreamError,
  extractGoogleErrorDetails,
} from '@/server/gateway/common/google-error-details';
import { QuotaRestrictionError } from './quota-restriction';
import { isGoogleProjectConsumerDenial } from '@/shared/auth/google-project-denial';
import { populateSyntheticArgonModels } from '@/modules/cloud-account/utils/quota-groups';
import {
  CloudOfficialModelIdsSchema,
  type CloudAICredits,
  type CloudSubscriptionState,
} from '../types';
import { normalizeQuotaModelId } from '../utils/quota-group-model-membership';
import { observeSubscription } from '../utils/subscription-tier';

// --- Constants & Config ---
const URLS = {
  TOKEN: 'https://oauth2.googleapis.com/token',
  TOKEN_INFO: 'https://oauth2.googleapis.com/tokeninfo',
  USER_INFO: 'https://www.googleapis.com/oauth2/v2/userinfo',
  AUTH: 'https://accounts.google.com/o/oauth2/v2/auth',
  LOAD_PROJECT: 'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
  SANDBOX_LOAD_PROJECT:
    'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:loadCodeAssist',
  DAILY_LOAD_PROJECT: 'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
  FETCH_CREDITS: 'https://cloudcode-pa.googleapis.com/v1internal:fetchCredits',
} as const;

const PROJECT_CONTEXT_ENDPOINTS = [
  URLS.DAILY_LOAD_PROJECT,
  URLS.SANDBOX_LOAD_PROJECT,
  URLS.LOAD_PROJECT,
] as const;

const QUOTA_API_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:fetchAvailableModels',
];

// Daily is the host the Antigravity app queries and the only one observed to return every group.
const QUOTA_SUMMARY_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary',
];

// Request timeout in milliseconds (30 seconds)
const REQUEST_TIMEOUT_MS = 30000;
const OAUTH_CLIENT_ERROR_CODES = new Set([
  'invalid_client',
  'unauthorized_client',
  'deleted_client',
]);
const INVALID_GRANT_RETRY_DELAY_MS = 500;

const OAuthErrorResponseSchema = z.object({
  error: z.string().optional(),
  error_description: z.string().optional(),
});

function parseOAuthErrorResponse(
  errorText: string,
): z.infer<typeof OAuthErrorResponseSchema> | null {
  try {
    const parsed = OAuthErrorResponseSchema.safeParse(JSON.parse(errorText));
    return parsed.success ? parsed.data : null;
  } catch {
    // Some OAuth endpoints or intermediaries can return plain-text errors.
    return null;
  }
}

export function extractOAuthErrorCode(errorText: string): string | null {
  const parsed = parseOAuthErrorResponse(errorText);
  if (parsed?.error) {
    return parsed.error.trim().toLowerCase();
  }

  const text = errorText.toLowerCase();
  for (const code of OAUTH_CLIENT_ERROR_CODES) {
    if (text.includes(code)) {
      return code;
    }
  }

  return null;
}

function extractOAuthErrorDescription(errorText: string): string | undefined {
  const parsed = parseOAuthErrorResponse(errorText);
  if (parsed?.error_description) {
    const normalized = Array.from(parsed.error_description, (character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 0x1f || codePoint === 0x7f ? ' ' : character;
    })
      .join('')
      .trim();
    return normalized === '' ? undefined : normalized.slice(0, 200);
  }
  return undefined;
}

export class OAuthTokenRefreshError extends GoogleApiDiagnosticError {
  constructor(
    readonly code: string | null,
    readonly status: number,
    readonly clientKey: string,
    readonly description?: string,
    http?: HttpResponseEvidence,
  ) {
    super(
      `Token refresh failed for OAuth client [${clientKey}]: ${code ?? `HTTP ${status}`}`,
      upstreamClassification(status, code, http),
    );
    this.name = 'OAuthTokenRefreshError';
  }
}

export function isClientMismatchError(errorText: string): boolean {
  const errorCode = extractOAuthErrorCode(errorText);
  return errorCode !== null && OAUTH_CLIENT_ERROR_CODES.has(errorCode);
}

interface GoogleApiRequestSignal {
  signal: AbortSignal;
  timeoutSignal: AbortSignal;
}

/** Combines a caller cancellation signal with a timeout while retaining their distinct causes. */
function createGoogleApiRequestSignal(
  ms: number,
  externalSignal?: AbortSignal,
): GoogleApiRequestSignal {
  const timeoutSignal = AbortSignal.timeout(ms);
  return {
    signal: externalSignal ? AbortSignal.any([timeoutSignal, externalSignal]) : timeoutSignal,
    timeoutSignal,
  };
}

interface GoogleApiHttpResponse {
  data: unknown;
  status: number;
  http?: HttpResponseEvidence;
}

type GoogleApiProxyOptions = Pick<AxiosRequestConfig, 'proxy'>;
type GoogleApiRequestBody = URLSearchParams | string;

interface GoogleApiRequestOptions extends GoogleApiProxyOptions {
  data?: GoogleApiRequestBody;
  headers?: AxiosRequestConfig['headers'];
  method: 'GET' | 'POST';
  signal: AbortSignal;
}

function isSuccessfulHttpStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

function shouldFallbackProjectContextStatus(status: number): boolean {
  return status === 408 || status === 404 || status === 429 || (status >= 500 && status < 600);
}

function responseDataToText(data: unknown): string {
  if (isString(data)) {
    return data;
  }
  if (data === null || data === undefined) {
    return '';
  }

  try {
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
}

function isTimedOutHttpRequest(error: unknown, timeoutSignal: AbortSignal): boolean {
  if (!timeoutSignal.aborted) {
    return false;
  }

  if (axios.isCancel(error)) {
    return true;
  }
  if (axios.isAxiosError(error)) {
    return error.code === 'ECONNABORTED' || error.code === 'ERR_CANCELED';
  }

  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

function parseAxiosProxyUrl(proxyUrl: string): AxiosProxyConfig {
  const parsed = new URL(proxyUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported HTTP proxy protocol: ${parsed.protocol}`);
  }

  const host = parsed.hostname.startsWith('[') ? parsed.hostname.slice(1, -1) : parsed.hostname;
  const protocol = parsed.protocol.slice(0, -1);
  const port = parsed.port === '' ? (protocol === 'https' ? 443 : 80) : Number(parsed.port);
  const hasCredentials = parsed.username !== '' || parsed.password !== '';

  return {
    auth: hasCredentials
      ? {
          password: decodeURIComponent(parsed.password),
          username: decodeURIComponent(parsed.username),
        }
      : undefined,
    host,
    port,
    protocol,
  };
}

async function requestGoogleApi(
  url: string,
  options: GoogleApiRequestOptions,
): Promise<GoogleApiHttpResponse> {
  const agent = createUpstreamProxyAgent(url, options.proxy, options.signal);
  try {
    const response = await axios.request<unknown>({
      data: options.data,
      headers: options.headers,
      method: options.method,
      // HTTPS must stay encrypted through HTTP(S) proxies; Axios absolute-form forwarding does not tunnel it.
      proxy: false,
      httpAgent: agent,
      httpsAgent: agent,
      signal: options.signal,
      url,
      validateStatus: () => true,
    });
    return {
      data: response.data,
      status: response.status,
      ...(!isSuccessfulHttpStatus(response.status)
        ? { http: readHttpResponseEvidence(response) }
        : {}),
    };
  } finally {
    agent?.destroy();
  }
}

const transientOAuthCodes = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'ENETUNREACH',
  'ERR_NETWORK',
]);

const MAX_OAUTH_RETRIES = 2;

function isTransientOAuthFailure(error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error)) {
    return false;
  }
  return typeof error.code === 'string' && transientOAuthCodes.has(error.code);
}

function shouldRetryExchange(status: number): boolean {
  return status === 429 || (status >= 500 && status < 600);
}

/** Keep the original request and deadline. Only exchange retries HTTP responses. */
async function requestOAuthWithRetry(
  url: typeof URLS.TOKEN | typeof URLS.USER_INFO,
  options: GoogleApiRequestOptions,
): Promise<GoogleApiHttpResponse> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await requestGoogleApi(url, options);
      if (
        url === URLS.USER_INFO ||
        attempt >= MAX_OAUTH_RETRIES ||
        !shouldRetryExchange(response.status)
      ) {
        return response;
      }
    } catch (error) {
      if (
        attempt >= MAX_OAUTH_RETRIES ||
        options.signal?.aborted ||
        !isTransientOAuthFailure(error)
      ) {
        throw error;
      }
    }
    await waitForAbortableDelay(500 * (attempt + 1), options.signal);
  }
}

async function waitForAbortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  }
  try {
    await delay(ms, undefined, { signal });
  } catch (error) {
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    }
    throw error;
  }
}

// --- Types ---

const TokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
  token_type: z.string().min(1),
  refresh_token: z.string().optional(),
  id_token: z.string().optional(),
  scope: z.string().optional(),
  oauth_client_key: z.string().optional(),
});

export type TokenResponse = z.infer<typeof TokenResponseSchema>;

export type { OAuthClientDescriptor };

export interface UserInfo {
  id: string;
  email: string;
  verified_email: boolean;
  name: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
}

export class GoogleUserInfoHttpError extends GoogleApiDiagnosticError {
  constructor(
    readonly status: number,
    http?: HttpResponseEvidence,
  ) {
    super(
      `Failed to fetch user info: HTTP ${status}`,
      upstreamClassification(status, undefined, http),
    );
    this.name = 'GoogleUserInfoHttpError';
  }
}

export interface GoogleApiRetryPolicy {
  stopOn429?: boolean;
}

export class GoogleApiHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GoogleApiHttpError';
  }
}

export const UserInfoSchema = z.object({
  id: z.string(),
  email: z.string(),
  verified_email: z.boolean().optional().default(false),
  name: z.string().optional(),
  given_name: z.string().optional(),
  family_name: z.string().optional(),
  picture: z.string().optional(),
});

export interface QuotaData {
  models: Record<string, ModelQuotaInfo>;
  official_model_ids?: string[];
  model_forwarding_rules?: Record<string, string>;
  subscription_tier?: string;
  subscription?: CloudSubscriptionState;
  is_forbidden?: boolean;
  ai_credits?: CloudAICredits;
  quota_groups?: QuotaGroup[];
}

export interface ModelQuotaInfo {
  percentage: number;
  resetTime: string;
  display_name?: string;
  supports_images?: boolean;
  supports_thinking?: boolean;
  thinking_budget?: number;
  thinking_level?: 'low' | 'medium' | 'high';
  recommended?: boolean;
  max_tokens?: number;
  max_output_tokens?: number;
  supported_mime_types?: Record<string, boolean>;
}

export interface QuotaBucket {
  bucket_id: string;
  window: string;
  remaining_fraction: number;
  reset_time: string;
  observed_at?: number;
  display_name?: string;
  description?: string;
}

export interface QuotaGroup {
  display_name: string;
  description?: string;
  buckets: QuotaBucket[];
}

// Internal schemas define the trust boundary for Google API responses.
const AvailableCreditRawSchema = z.object({
  creditType: z.string().optional(),
  creditAmount: z.union([z.string(), z.number()]).optional(),
  minimumCreditAmountForUsage: z.union([z.string(), z.number()]).optional(),
});

const TierRawSchema = z.object({
  is_default: z.boolean().optional(),
  id: z
    .string()
    .max(256)
    .nullish()
    .transform((value) => value ?? undefined),
  quotaTier: z.string().optional(),
  name: z
    .string()
    .max(256)
    .nullish()
    .transform((value) => value ?? undefined),
  slug: z.string().optional(),
  availableCredits: z.array(AvailableCreditRawSchema).optional(),
});

const LoadProjectResponseSchema = z.object({
  cloudaicompanionProject: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  currentTier: TierRawSchema.nullish().transform((value) => value ?? undefined),
  paidTier: TierRawSchema.nullish().transform((value) => value ?? undefined),
  allowedTiers: z
    .array(TierRawSchema)
    .nullish()
    .transform((value) => value ?? undefined),
  ineligibleTiers: z
    .array(z.object({ reasonCode: z.string().optional() }))
    .nullish()
    .transform((value) => value ?? undefined),
});

const ProviderThinkingLevelSchema = z
  .union([z.string(), z.number().int()])
  .nullish()
  .transform((value): ModelQuotaInfo['thinking_level'] => {
    if (value === null || value === undefined) {
      return undefined;
    }
    switch (String(value).trim().toLowerCase()) {
      case '1':
      case 'low':
        return 'low';
      case '2':
      case 'medium':
        return 'medium';
      case '3':
      case 'high':
      case '100':
        // Keep the stored tier compatible. Named Gemini 4 routes restore XHigh on the wire.
        return 'high';
      default:
        return undefined;
    }
  })
  .catch(undefined);

const ModelInfoRawSchema = z.object({
  disabled: z.boolean().optional().catch(true),
  quotaInfo: z
    .object({
      remainingFraction: z.number().optional(),
      resetTime: z.string().optional(),
    })
    .optional(),
  displayName: z.string().optional(),
  supportsImages: z.boolean().optional(),
  supportsThinking: z.boolean().optional(),
  thinkingBudget: z.number().optional(),
  thinkingLevel: ProviderThinkingLevelSchema,
  recommended: z.boolean().optional(),
  maxTokens: z.number().optional(),
  maxOutputTokens: z.number().optional(),
  supportedMimeTypes: z.record(z.string(), z.boolean()).optional(),
});

const FetchModelsResponseSchema = z.object({
  models: z.record(z.string(), ModelInfoRawSchema).optional(),
  agentModelSorts: z
    .array(z.object({ groups: z.array(z.object({ modelIds: CloudOfficialModelIdsSchema })) }))
    .optional()
    .catch(undefined),
  imageGenerationModelIds: CloudOfficialModelIdsSchema.optional().catch(undefined),
  tieredModelIds: z.record(z.string(), CloudOfficialModelIdsSchema).optional().catch(undefined),
  deprecatedModelIds: z
    .record(z.string(), z.object({ newModelId: z.string().optional() }))
    .optional(),
});

const QuotaSummaryResponseSchema = z.object({
  groups: z
    .array(
      z.object({
        displayName: z.string().optional(),
        description: z.string().optional(),
        buckets: z
          .array(
            z.object({
              bucketId: z.string().optional(),
              window: z.string().optional(),
              remainingFraction: z.number().min(0).max(1).optional(),
              resetTime: z.string().optional(),
              displayName: z.string().optional(),
              description: z.string().optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

type ModelInfoRaw = z.infer<typeof ModelInfoRawSchema>;
type LoadProjectResponse = z.infer<typeof LoadProjectResponseSchema>;
type FetchModelsResponse = z.infer<typeof FetchModelsResponseSchema>;
type QuotaSummaryResponse = z.infer<typeof QuotaSummaryResponseSchema>;

interface ProjectContext {
  projectId?: string;
  subscriptionTier?: string;
  subscription?: CloudSubscriptionState;
}

function parseTokenResponse(
  payload: unknown,
  oauthClientKey: string,
  status: number,
): TokenResponse {
  const parsed = TokenResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new GoogleApiDiagnosticError('Received malformed OAuth token response from Google APIs', {
      reason: 'malformed-response',
      upstreamStatus: status,
    });
  }

  return {
    ...parsed.data,
    oauth_client_key: oauthClientKey,
  };
}

function parseLoadProjectResponse(payload: unknown): LoadProjectResponse {
  const parsed = LoadProjectResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error('Received malformed project context response from Google APIs');
  }
  return parsed.data;
}

function parseFetchModelsResponse(payload: unknown): FetchModelsResponse {
  const parsed = FetchModelsResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error('Received malformed quota response from Google APIs');
  }
  return parsed.data;
}

function parseQuotaSummaryResponse(payload: unknown): QuotaSummaryResponse {
  const parsed = QuotaSummaryResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error('Received malformed quota summary response from Google APIs');
  }
  return parsed.data;
}

function buildInternalApiHeaders(
  accessToken: string,
  userAgent = buildUserAgent(resolveLocalInstalledVersion() ?? FALLBACK_VERSION),
): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'User-Agent': userAgent,
    'Content-Type': 'application/json',
  };
}

function isTrackedModel(modelName: string): boolean {
  return /^(gemini|claude|gpt|image|imagen)/i.test(modelName);
}

function toModelQuotaInfo(modelName: string, info: ModelInfoRaw): ModelQuotaInfo | null {
  if (info.disabled || !isTrackedModel(modelName) || !info.quotaInfo) {
    return null;
  }

  const fraction = info.quotaInfo.remainingFraction ?? 0;
  return {
    percentage: Math.floor(fraction * 100),
    resetTime: info.quotaInfo.resetTime || '',
    display_name: info.displayName,
    supports_images: info.supportsImages,
    supports_thinking: info.supportsThinking,
    thinking_budget: info.thinkingBudget,
    thinking_level: info.thinkingLevel,
    recommended: info.recommended,
    max_tokens: info.maxTokens,
    max_output_tokens: info.maxOutputTokens,
    supported_mime_types: info.supportedMimeTypes,
  };
}

function toOfficialModelIds(data: FetchModelsResponse): string[] | undefined {
  const { agentModelSorts, imageGenerationModelIds, tieredModelIds } = data;
  if (!agentModelSorts && !imageGenerationModelIds && !tieredModelIds) {
    return undefined;
  }

  const listed = new Set(
    [
      ...(agentModelSorts ?? []).flatMap((sort) => sort.groups.flatMap((group) => group.modelIds)),
      ...(imageGenerationModelIds ?? []),
      ...Object.values(tieredModelIds ?? {}).flat(),
    ].map(normalizeQuotaModelId),
  );
  const enabled = Object.entries(data.models ?? {})
    .map(([id, info]) => ({ id: normalizeQuotaModelId(id), disabled: info.disabled }))
    .filter(({ id, disabled }) => !disabled && listed.has(id))
    .map(({ id }) => id);

  return [...new Set(enabled)].slice(0, 1024);
}

function toModelForwardingRules(
  deprecatedModelIds: FetchModelsResponse['deprecatedModelIds'],
): Record<string, string> | undefined {
  if (!deprecatedModelIds || Object.keys(deprecatedModelIds).length === 0) {
    return undefined;
  }

  const forwardingRules: Record<string, string> = {};
  for (const [oldModelId, deprecatedInfo] of Object.entries(deprecatedModelIds)) {
    if (isString(deprecatedInfo.newModelId) && deprecatedInfo.newModelId !== '') {
      forwardingRules[oldModelId] = deprecatedInfo.newModelId;
    }
  }

  return Object.keys(forwardingRules).length > 0 ? forwardingRules : undefined;
}

function toQuotaGroups(data: QuotaSummaryResponse): QuotaGroup[] | undefined {
  if (!Array.isArray(data.groups) || data.groups.length === 0) {
    return undefined;
  }

  const observedAt = Date.now();
  const groups = data.groups.map((group) => ({
    display_name: group.displayName || '',
    description: group.description,
    buckets: Array.isArray(group.buckets)
      ? group.buckets.flatMap((bucket) =>
          bucket.remainingFraction === undefined
            ? []
            : [
                {
                  bucket_id: bucket.bucketId || '',
                  window: bucket.window || '',
                  remaining_fraction: bucket.remainingFraction,
                  reset_time: bucket.resetTime || '',
                  observed_at: observedAt,
                  display_name: bucket.displayName,
                  description: bucket.description,
                },
              ],
        )
      : [],
  }));

  return groups;
}

function parseCreditAmount(value: string | number | undefined): number | undefined {
  if (value === undefined || (typeof value === 'string' && !value.trim())) {
    return undefined;
  }
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : undefined;
}

function extractAiCreditsFromProjectContext(payload: LoadProjectResponse): CloudAICredits | null {
  const availableCredits = payload.paidTier?.availableCredits;
  const availableCredit =
    availableCredits?.find((credit) => credit.creditType === 'GOOGLE_ONE_AI') ??
    availableCredits?.[0];
  if (!availableCredit) {
    return null;
  }

  const credits = parseCreditAmount(availableCredit.creditAmount);
  if (credits === undefined) {
    return null;
  }
  const minimumForOverage =
    availableCredit.creditType === 'GOOGLE_ONE_AI' || availableCredit.creditType === undefined
      ? parseCreditAmount(availableCredit.minimumCreditAmountForUsage)
      : undefined;
  return {
    credits,
    expiryDate: '',
    ...(minimumForOverage === undefined ? {} : { minimumForOverage }),
  };
}

// --- Service Implementation ---

export class GoogleAPIService {
  static listOAuthClients(): OAuthClientDescriptor[] {
    return OAuthClientRegistryService.listOAuthClients();
  }

  static getActiveOAuthClientKey(): string {
    return OAuthClientRegistryService.getActiveOAuthClientKey();
  }

  static setActiveOAuthClientKey(clientKey: string): void {
    OAuthClientRegistryService.setActiveOAuthClientKey(clientKey);
  }

  static normalizeRefreshedOAuthClientKey(
    currentToken: { oauth_client_key?: string; project_id?: string },
    refreshedClientKey?: string,
  ): string | undefined {
    return OAuthClientRegistryService.normalizeRefreshedOAuthClientKey(
      currentToken,
      refreshedClientKey,
    );
  }

  private static getAxiosOptions(proxyUrl?: string): GoogleApiProxyOptions {
    const proxyTraceEnabled = process.env.DEBUG_PROXY_TRACE === '1';

    if (proxyUrl && proxyUrl.length > 0) {
      if (proxyTraceEnabled) {
        logger.info('[GoogleAPIService] Proxy source: account proxy_url');
      }
      return {
        proxy: parseAxiosProxyUrl(proxyUrl),
      };
    }
    try {
      const config = ConfigManager.loadConfig();
      if (config.proxy?.upstream_proxy?.enabled) {
        assertValidUpstreamProxyConfig(config.proxy.upstream_proxy);
        if (proxyTraceEnabled) {
          logger.info('[GoogleAPIService] Proxy source: config.proxy.upstream_proxy.url');
        }
        return {
          proxy: parseAxiosProxyUrl(config.proxy.upstream_proxy.url),
        };
      }
    } catch (e) {
      if (e instanceof UpstreamProxyConfigurationError) {
        throw e;
      }
      logger.error('[GoogleAPIService] Proxy configuration error', e);
      throw e;
    }

    const httpProxy = process.env.http_proxy?.trim() || process.env.HTTP_PROXY?.trim();
    const httpsProxy = process.env.https_proxy?.trim() || process.env.HTTPS_PROXY?.trim();
    const electronProxyServer = process.env.ELECTRON_PROXY_SERVER?.trim();

    if (httpProxy || httpsProxy) {
      if (proxyTraceEnabled) {
        logger.info('[GoogleAPIService] Proxy source: HTTP(S)_PROXY env');
      }
      // Axios' Node adapter reads HTTP(S)_PROXY and NO_PROXY through proxy-from-env.
      return {};
    }

    if (electronProxyServer) {
      if (proxyTraceEnabled) {
        logger.info('[GoogleAPIService] Proxy source: ELECTRON_PROXY_SERVER env');
      }
      return {
        proxy: parseAxiosProxyUrl(electronProxyServer),
      };
    }

    if (proxyTraceEnabled) {
      logger.info('[GoogleAPIService] Proxy source: none');
    }

    return {};
  }

  /**
   * Generates the OAuth2 authorization URL.
   */
  static getAuthUrl(
    oauthClientKey: string | undefined,
    session: { redirectUri: string; state: string },
  ): string {
    assertValidUpstreamProxyConfig(ConfigManager.loadConfig().proxy.upstream_proxy);
    const oauthClient = OAuthClientRegistryService.selectAuthClient(oauthClientKey);

    const params = new URLSearchParams({
      access_type: 'offline',
      scope: GOOGLE_OAUTH_SCOPE,
      prompt: 'consent',
      response_type: 'code',
      client_id: oauthClient.client_id,
      redirect_uri: session.redirectUri,
      include_granted_scopes: 'true',
      state: session.state,
    });

    return `${URLS.AUTH}?${params.toString()}`;
  }

  /**
   * Exchanges an authorization code for tokens.
   */
  static async exchangeCode(
    code: string,
    proxyUrl: string | undefined,
    preferredClientKey: string | undefined,
    sessionRedirectUri: string,
  ): Promise<TokenResponse> {
    const candidates = OAuthClientRegistryService.getCandidateClients(preferredClientKey);
    if (candidates.length === 0) {
      throw new Error('No OAuth clients configured');
    }

    const axiosOptions = this.getAxiosOptions(proxyUrl);
    const attemptErrors: string[] = [];
    let lastFailure: CauseClassification | undefined;

    for (const client of candidates) {
      const params = new URLSearchParams({
        client_id: client.client_id,
        client_secret: client.client_secret,
        code,
        redirect_uri: sessionRedirectUri,
        grant_type: 'authorization_code',
      });

      logger.info(
        `[GoogleAPIService] Attempting token exchange with client=${client.key}, endpoint=${URLS.TOKEN}`,
      );
      logger.info(
        `[GoogleAPIService] Axios options: ${JSON.stringify({ hasExplicitProxy: axiosOptions.proxy !== undefined })}`,
      );

      const requestSignal = createGoogleApiRequestSignal(REQUEST_TIMEOUT_MS);
      let response: GoogleApiHttpResponse;
      try {
        response = await requestOAuthWithRetry(URLS.TOKEN, {
          data: params,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          method: 'POST',
          signal: requestSignal.signal,
          ...axiosOptions,
        });
      } catch (error) {
        logger.error(`[GoogleAPIService] Token exchange transport failed for client=${client.key}`);
        if (requestSignal.timeoutSignal.aborted) {
          throw new GoogleApiDiagnosticError(
            'Token exchange timed out. Please check your network connection and try again.',
            { reason: 'timed-out' },
            error,
          );
        }
        throw new GoogleApiDiagnosticError(
          'Token exchange transport failed',
          { reason: 'network-failed' },
          error,
        );
      }

      logger.info(
        `[GoogleAPIService] Axios response received for client=${client.key}: status=${response.status}`,
      );

      if (isSuccessfulHttpStatus(response.status)) {
        return parseTokenResponse(response.data, client.key, response.status);
      }

      const text = responseDataToText(response.data);
      lastFailure = upstreamClassification(
        response.status,
        parseOAuthErrorResponse(text)?.error,
        response.http,
      );
      attemptErrors.push(
        `${client.key} => ${extractOAuthErrorCode(text) ?? `HTTP ${response.status}`}`,
      );
      if (isClientMismatchError(text)) {
        logger.warn(
          `[GoogleAPIService] Token exchange failed for OAuth client '${client.key}', trying next client`,
        );
        continue;
      }

      throw new GoogleApiDiagnosticError(
        `Token exchange failed for client [${client.key}]: ${extractOAuthErrorCode(text) ?? `HTTP ${response.status}`}`,
        upstreamClassification(
          response.status,
          parseOAuthErrorResponse(text)?.error,
          response.http,
        ),
      );
    }

    throw new GoogleApiDiagnosticError(
      `Token exchange failed for all OAuth clients: ${attemptErrors.join(' | ')}`,
      lastFailure ?? { reason: 'unknown' },
    );
  }

  /**
   * Refreshes an access token using a refresh token.
   */
  static async refreshAccessToken(
    refreshToken: string,
    proxyUrl?: string,
    preferredClientKey?: string,
    requestSignal?: AbortSignal,
  ): Promise<TokenResponse> {
    requestSignal?.throwIfAborted();
    const candidates = OAuthClientRegistryService.getCandidateClients(preferredClientKey);
    if (candidates.length === 0) {
      throw new Error('No OAuth clients configured');
    }

    const axiosOptions = this.getAxiosOptions(proxyUrl);
    const attemptErrors: string[] = [];
    let lastFailure: CauseClassification | undefined;

    for (const client of candidates) {
      const params = new URLSearchParams({
        client_id: client.client_id,
        client_secret: client.client_secret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      });

      for (let attempt = 0; attempt < 2; attempt += 1) {
        requestSignal?.throwIfAborted();
        const requestAbort = createGoogleApiRequestSignal(REQUEST_TIMEOUT_MS, requestSignal);
        let response: GoogleApiHttpResponse;
        try {
          response = await requestGoogleApi(URLS.TOKEN, {
            data: params,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            method: 'POST',
            signal: requestAbort.signal,
            ...axiosOptions,
          });
        } catch (error) {
          if (isTimedOutHttpRequest(error, requestAbort.timeoutSignal)) {
            throw new GoogleApiDiagnosticError(
              'Token refresh timed out. Please check your network connection and try again.',
              { reason: 'timed-out' },
              error,
            );
          }
          if (error instanceof UpstreamProxyConfigurationError || requestSignal?.aborted) {
            throw error;
          }
          throw new GoogleApiDiagnosticError(
            'Token refresh transport failed',
            { reason: 'network-failed' },
            error,
          );
        }

        requestSignal?.throwIfAborted();
        if (isSuccessfulHttpStatus(response.status)) {
          return parseTokenResponse(response.data, client.key, response.status);
        }

        const text = responseDataToText(response.data);
        lastFailure = upstreamClassification(
          response.status,
          parseOAuthErrorResponse(text)?.error,
          response.http,
        );
        const errorCode = extractOAuthErrorCode(text);
        attemptErrors.push(`${client.key} => ${errorCode ?? `HTTP ${response.status}`}`);
        if (errorCode === 'invalid_grant' && attempt === 0) {
          await waitForAbortableDelay(INVALID_GRANT_RETRY_DELAY_MS, requestSignal);
          continue;
        }
        if (isClientMismatchError(text)) {
          logger.warn(
            `[GoogleAPIService] Token refresh failed for OAuth client '${client.key}', trying next client`,
          );
          break;
        }

        throw new OAuthTokenRefreshError(
          errorCode,
          response.status,
          client.key,
          extractOAuthErrorDescription(text),
          response.http,
        );
      }
    }

    throw new GoogleApiDiagnosticError(
      `Token refresh failed for all OAuth clients: ${attemptErrors.join(' | ')}`,
      lastFailure ?? { reason: 'unknown' },
    );
  }

  /**
   * Fetches user profile information.
   */
  static async getUserInfo(
    accessToken: string,
    proxyUrl?: string,
    requestSignal?: AbortSignal,
  ): Promise<UserInfo> {
    const requestAbort = createGoogleApiRequestSignal(REQUEST_TIMEOUT_MS, requestSignal);
    let response: GoogleApiHttpResponse;
    try {
      response = await requestOAuthWithRetry(URLS.USER_INFO, {
        headers: { Authorization: `Bearer ${accessToken}` },
        method: 'GET',
        signal: requestAbort.signal,
        ...this.getAxiosOptions(proxyUrl),
      });
    } catch (error) {
      if (isTimedOutHttpRequest(error, requestAbort.timeoutSignal)) {
        throw new GoogleApiDiagnosticError(
          'User info request timed out. Please check your network connection and try again.',
          { reason: 'timed-out' },
          error,
        );
      }
      if (error instanceof UpstreamProxyConfigurationError || requestSignal?.aborted) {
        throw error;
      }
      throw new GoogleApiDiagnosticError(
        'User info transport failed',
        { reason: 'network-failed' },
        error,
      );
    }

    if (!isSuccessfulHttpStatus(response.status)) {
      throw new GoogleUserInfoHttpError(response.status, response.http);
    }

    try {
      const parsed = UserInfoSchema.parse(response.data);

      return {
        ...parsed,
        // Google may omit profile claims such as family_name for accounts with limited profile data.
        name: parsed.name ?? parsed.email,
      };
    } catch (err) {
      logger.error('[GoogleAPIService] Malformed user info response');
      throw new GoogleApiDiagnosticError(
        'Received malformed user info from Google APIs',
        { reason: 'malformed-response', upstreamStatus: response.status },
        err,
      );
    }
  }

  public static async getGrantedScopes(
    accessToken: string,
    proxyUrl?: string,
    requestSignal?: AbortSignal,
  ): Promise<Set<string>> {
    const requestAbort = createGoogleApiRequestSignal(REQUEST_TIMEOUT_MS, requestSignal);
    const response = await requestGoogleApi(URLS.TOKEN_INFO, {
      headers: { Authorization: `Bearer ${accessToken}` },
      method: 'GET',
      signal: requestAbort.signal,
      ...this.getAxiosOptions(proxyUrl),
    });
    if (!isSuccessfulHttpStatus(response.status) || !isObjectLike(response.data)) {
      throw new GoogleApiDiagnosticError('OAuth scope inspection failed', {
        reason: 'unknown',
      });
    }
    const scope = (response.data as { scope?: unknown }).scope;
    if (typeof scope !== 'string') {
      throw new GoogleApiDiagnosticError('OAuth scope inspection returned no scope', {
        reason: 'malformed-response',
      });
    }
    return new Set(scope.split(/\s+/).filter(Boolean));
  }

  public static async fetchProjectContext(
    accessToken: string,
    proxyUrl?: string,
    signal?: AbortSignal,
    deadlineAt = Date.now() + REQUEST_TIMEOUT_MS,
    proxyOptions?: GoogleApiProxyOptions,
    retryPolicy?: GoogleApiRetryPolicy,
  ): Promise<ProjectContext> {
    const body = {
      metadata: { ideType: 'ANTIGRAVITY' },
    };

    let projectId: string | undefined;
    let subscriptionTier: string | undefined;
    let subscription: CloudSubscriptionState | undefined;
    let lastError: unknown;
    const axiosOptions = proxyOptions ?? this.getAxiosOptions(proxyUrl);

    for (
      let endpointIndex = 0;
      endpointIndex < PROJECT_CONTEXT_ENDPOINTS.length;
      endpointIndex += 1
    ) {
      signal?.throwIfAborted();
      const endpoint = PROJECT_CONTEXT_ENDPOINTS[endpointIndex];
      const hasNextEndpoint = endpointIndex < PROJECT_CONTEXT_ENDPOINTS.length - 1;
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) {
        lastError = new Error('Google API request deadline exceeded during project-context lookup');
        break;
      }
      let response: GoogleApiHttpResponse;

      try {
        response = await requestGoogleApi(endpoint, {
          data: JSON.stringify(body),
          headers: buildInternalApiHeaders(accessToken),
          method: 'POST',
          signal: createGoogleApiRequestSignal(remainingMs, signal).signal,
          ...axiosOptions,
        });
        if (Date.now() >= deadlineAt) {
          throw new Error('Google API request deadline exceeded during project-context lookup');
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (retryPolicy?.stopOn429 && axios.isAxiosError(error) && error.response?.status === 429) {
          lastError = new GoogleApiHttpError(429, error.message);
          break;
        }
        lastError = error;
        if (hasNextEndpoint) {
          logger.warn(
            `[GoogleAPIService] loadCodeAssist transport failure at ${endpoint}, falling back to the next endpoint`,
          );
          continue;
        }
        logger.warn(`[GoogleAPIService] loadCodeAssist transport failure at ${endpoint}`);
        break;
      }

      signal?.throwIfAborted();
      if (isSuccessfulHttpStatus(response.status)) {
        const data = parseLoadProjectResponse(response.data);
        if (isString(data.cloudaicompanionProject)) {
          projectId = data.cloudaicompanionProject;
        }
        const observedSubscription = observeSubscription(data, Date.now());
        subscription = observedSubscription;
        subscriptionTier = observedSubscription.observation.tier;
        break;
      }

      lastError = new GoogleApiHttpError(
        response.status,
        `HTTP ${response.status}: ${responseDataToText(response.data)}`,
      );
      if (retryPolicy?.stopOn429 && response.status === 429) {
        break;
      }
      if (!hasNextEndpoint || !shouldFallbackProjectContextStatus(response.status)) {
        break;
      }

      logger.warn(
        `[GoogleAPIService] loadCodeAssist endpoint ${endpoint} returned ${response.status}, falling back to the next endpoint`,
      );
    }

    if (!projectId && !subscriptionTier) {
      throw lastError || new Error('Failed to fetch project context after multiple attempts.');
    }

    return {
      projectId,
      subscriptionTier,
      subscription,
    };
  }

  public static async fetchProjectId(
    accessToken: string,
    proxyUrl?: string,
    signal?: AbortSignal,
    retryPolicy?: GoogleApiRetryPolicy,
  ): Promise<string | null> {
    const context = signal
      ? await this.fetchProjectContext(
          accessToken,
          proxyUrl,
          signal,
          undefined,
          undefined,
          retryPolicy,
        )
      : await this.fetchProjectContext(
          accessToken,
          proxyUrl,
          undefined,
          undefined,
          undefined,
          retryPolicy,
        );
    return context.projectId ?? null;
  }

  static async fetchAICredits(
    accessToken: string,
    proxyUrl?: string,
  ): Promise<CloudAICredits | null> {
    try {
      const axiosOptions = this.getAxiosOptions(proxyUrl);
      const discoveryVersion = resolveLocalInstalledVersion() ?? FALLBACK_VERSION;
      const fallbackResponse = await requestGoogleApi(URLS.DAILY_LOAD_PROJECT, {
        data: JSON.stringify({
          metadata: {
            ide_type: 'ANTIGRAVITY',
            ide_version: discoveryVersion,
            ide_name: 'antigravity',
          },
        }),
        headers: buildInternalApiHeaders(accessToken),
        method: 'POST',
        signal: createGoogleApiRequestSignal(REQUEST_TIMEOUT_MS).signal,
        ...axiosOptions,
      });

      if (!isSuccessfulHttpStatus(fallbackResponse.status)) {
        if (fallbackResponse.status === 401) {
          throw new Error('UNAUTHORIZED');
        }
        return null;
      }

      const fallbackData = parseLoadProjectResponse(fallbackResponse.data);
      return extractAiCreditsFromProjectContext(fallbackData);
    } catch (error) {
      if (error instanceof Error && error.message === 'UNAUTHORIZED') {
        throw error;
      }
      return null;
    }
  }

  private static toQuotaData(
    data: FetchModelsResponse,
    subscriptionTier: string | undefined,
  ): QuotaData {
    const result: QuotaData = {
      models: {},
      subscription_tier: subscriptionTier,
      is_forbidden: false,
    };
    const officialModelIds = toOfficialModelIds(data);
    if (officialModelIds) {
      result.official_model_ids = officialModelIds;
    }

    for (const [modelName, modelInfoRaw] of Object.entries(data.models || {})) {
      const modelQuota = toModelQuotaInfo(modelName, modelInfoRaw);
      if (modelQuota) {
        result.models[modelName] = modelQuota;
      }
    }

    const modelForwardingRules = toModelForwardingRules(data.deprecatedModelIds);
    if (modelForwardingRules) {
      result.model_forwarding_rules = modelForwardingRules;
    }

    return result;
  }

  private static shouldFallbackQuotaEndpoint(status: number): boolean {
    return status === 429 || status >= 500;
  }

  private static isPermanentQuotaHttp4xx(errorMsg: string): boolean {
    return /^HTTP 4\d{2}\b/.test(errorMsg) && !errorMsg.startsWith('HTTP 429');
  }

  /**
   * Core logic: Fetches detailed model quota information.
   */
  static async fetchQuota(
    accessToken: string,
    proxyUrl?: string,
    signal?: AbortSignal,
    retryPolicy?: GoogleApiRetryPolicy,
    configuredProjectId?: string,
  ): Promise<QuotaData> {
    const deadlineAt = Date.now() + REQUEST_TIMEOUT_MS;
    const axiosOptions = this.getAxiosOptions(proxyUrl);
    let projectContext: ProjectContext = {};
    try {
      projectContext = await this.fetchProjectContext(
        accessToken,
        proxyUrl,
        signal,
        deadlineAt,
        axiosOptions,
        retryPolicy,
      );
    } catch (error) {
      signal?.throwIfAborted();
      if (retryPolicy?.stopOn429 && error instanceof GoogleApiHttpError && error.status === 429) {
        throw error;
      }
      projectContext = {
        subscription: { refresh_status: 'failed', checked_at: Date.now() },
      };
      logger.warn('[GoogleAPIService] Project context unavailable; continuing quota lookup', error);
    }

    const { projectId, subscriptionTier } = projectContext;

    const explicitProjectId = configuredProjectId?.trim() || undefined;
    const quotaProjectId = explicitProjectId || projectId;
    let currentPayload: { project?: string } = quotaProjectId ? { project: quotaProjectId } : {};
    let lastError: Error | null = null;

    for (let endpointIndex = 0; endpointIndex < QUOTA_API_ENDPOINTS.length; endpointIndex++) {
      const endpoint = QUOTA_API_ENDPOINTS[endpointIndex];
      const hasNextEndpoint = endpointIndex + 1 < QUOTA_API_ENDPOINTS.length;
      while (true) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= 0) {
          throw new Error('Google API request deadline exceeded during quota lookup');
        }
        signal?.throwIfAborted();
        try {
          const response = await requestGoogleApi(endpoint, {
            data: JSON.stringify(currentPayload),
            headers: buildInternalApiHeaders(accessToken),
            method: 'POST',
            signal: createGoogleApiRequestSignal(remainingMs, signal).signal,
            ...axiosOptions,
          });
          if (Date.now() >= deadlineAt) {
            throw new Error('Google API request deadline exceeded during quota lookup');
          }

          signal?.throwIfAborted();
          if (!isSuccessfulHttpStatus(response.status)) {
            const status = response.status;

            if (status === 403) {
              if (
                !explicitProjectId &&
                currentPayload.project &&
                isGoogleProjectConsumerDenial(response.data, currentPayload.project)
              ) {
                logger.warn(
                  '[GoogleAPIService] Quota API rejected the project consumer; retrying without project ID',
                );
                currentPayload = {};
                continue;
              }

              const text = responseDataToText(response.data);
              const denial = classifyForbiddenUpstreamError({
                details: extractGoogleErrorDetails(response.data),
                body: text,
              });
              if (denial.kind === 'location_ineligible') {
                throw new GoogleApiHttpError(
                  403,
                  'HTTP 403 - Gemini Code Assist is unavailable in this location',
                );
              }
              const error = new Error(text ? `FORBIDDEN: ${text}` : 'FORBIDDEN');
              Reflect.set(error, 'status', 403);
              Reflect.set(error, 'responseData', response.data);
              throw error;
            }
            if (status === 401) {
              throw new Error('UNAUTHORIZED');
            }

            const text = responseDataToText(response.data);
            const errorMsg = `HTTP ${status} - ${text}`;
            if (retryPolicy?.stopOn429 && status === 429) {
              throw new GoogleApiHttpError(status, errorMsg);
            }
            if (hasNextEndpoint && this.shouldFallbackQuotaEndpoint(status)) {
              logger.warn(
                `[GoogleAPIService] Quota API ${endpoint} returned ${status}, falling back to next endpoint`,
              );
              lastError = new Error(errorMsg);

              await waitForAbortableDelay(
                Math.min(1000, Math.max(0, deadlineAt - Date.now())),
                signal,
              );
              break;
            }

            throw new Error(errorMsg);
          }

          const data = parseFetchModelsResponse(response.data);
          const result = this.toQuotaData(data, subscriptionTier);
          if (projectContext.subscription) {
            result.subscription = projectContext.subscription;
          }
          const quotaGroups = await this.fetchQuotaSummary(
            accessToken,
            currentPayload.project,
            axiosOptions,
            signal,
            deadlineAt,
            retryPolicy,
            Boolean(explicitProjectId),
          );
          signal?.throwIfAborted();
          if (quotaGroups) {
            result.quota_groups = quotaGroups;
            populateSyntheticArgonModels(result.models, quotaGroups);
          }

          if (endpointIndex > 0) {
            logger.info(
              `[GoogleAPIService] Quota API fallback succeeded at endpoint #${endpointIndex + 1}`,
            );
          }

          return result;
        } catch (error: unknown) {
          signal?.throwIfAborted();
          if (
            retryPolicy?.stopOn429 &&
            error instanceof GoogleApiHttpError &&
            error.status === 429
          ) {
            throw error;
          }
          if (
            retryPolicy?.stopOn429 &&
            axios.isAxiosError(error) &&
            error.response?.status === 429
          ) {
            throw new GoogleApiHttpError(429, error.message);
          }
          const errorMsg = error instanceof Error ? error.message : String(error);
          lastError = error instanceof Error ? error : new Error(String(error));

          // Abort retries for auth errors
          if (
            errorMsg === 'FORBIDDEN' ||
            errorMsg.startsWith('FORBIDDEN:') ||
            errorMsg === 'UNAUTHORIZED'
          ) {
            throw error;
          }

          if (hasNextEndpoint && !this.isPermanentQuotaHttp4xx(errorMsg)) {
            logger.warn(
              `[GoogleAPIService] Quota API request failed at ${endpoint}: ${errorMsg}. Falling back to next endpoint`,
            );
            await waitForAbortableDelay(
              Math.min(1000, Math.max(0, deadlineAt - Date.now())),
              signal,
            );
            break;
          }

          throw lastError;
        }
      }
    }

    throw lastError || new Error('Quota check failed');
  }

  private static async fetchQuotaSummary(
    accessToken: string,
    projectId: string | undefined,
    axiosOptions: GoogleApiProxyOptions,
    signal: AbortSignal | undefined,
    deadlineAt: number,
    retryPolicy?: GoogleApiRetryPolicy,
    requireProject = false,
  ): Promise<QuotaGroup[] | undefined> {
    let currentPayload: { project?: string } = projectId ? { project: projectId } : {};
    // Model-specific groups such as Gemini 4 Argon are not returned to the bare client identity.
    const headers = buildInternalApiHeaders(
      accessToken,
      buildHubUserAgent(resolveHubClientVersion()),
    );

    for (const endpoint of QUOTA_SUMMARY_ENDPOINTS) {
      while (true) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= 0) {
          return undefined;
        }
        signal?.throwIfAborted();
        try {
          const response = await requestGoogleApi(endpoint, {
            data: JSON.stringify(currentPayload),
            headers,
            method: 'POST',
            signal: createGoogleApiRequestSignal(remainingMs, signal).signal,
            ...axiosOptions,
          });
          if (Date.now() >= deadlineAt) {
            return undefined;
          }

          signal?.throwIfAborted();
          if (!isSuccessfulHttpStatus(response.status)) {
            if (retryPolicy?.stopOn429 && response.status === 429) {
              throw new GoogleApiHttpError(429, `HTTP 429: ${responseDataToText(response.data)}`);
            }
            logger.warn(
              `[GoogleAPIService] Quota summary API ${endpoint} returned ${response.status}`,
            );
            if (response.status === 403) {
              const restriction = QuotaRestrictionError.fromSummary(response.data);
              if (restriction) {
                throw restriction;
              }
            }
            if (
              response.status === 403 &&
              !requireProject &&
              currentPayload.project &&
              isGoogleProjectConsumerDenial(response.data, currentPayload.project)
            ) {
              logger.warn(
                '[GoogleAPIService] Quota summary rejected the project consumer; retrying without project ID',
              );
              currentPayload = {};
              continue;
            }
            if (
              response.status !== 408 &&
              response.status !== 429 &&
              !(response.status >= 500 && response.status < 600)
            ) {
              return undefined;
            }
            break;
          }

          try {
            return toQuotaGroups(parseQuotaSummaryResponse(response.data));
          } catch (error) {
            logger.warn('[GoogleAPIService] Quota summary response is invalid', error);
            return undefined;
          }
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof QuotaRestrictionError) {
            throw error;
          }
          if (
            retryPolicy?.stopOn429 &&
            error instanceof GoogleApiHttpError &&
            error.status === 429
          ) {
            throw error;
          }
          if (
            retryPolicy?.stopOn429 &&
            axios.isAxiosError(error) &&
            error.response?.status === 429
          ) {
            throw new GoogleApiHttpError(429, error.message);
          }
          logger.warn(`[GoogleAPIService] Quota summary API request failed at ${endpoint}`, error);
          break;
        }
      }
    }

    return undefined;
  }
}
