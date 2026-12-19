import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { CloudAccount, CloudQuotaData } from '@/modules/cloud-account/types';
import {
  GoogleAPIService,
  GoogleApiHttpError,
  OAuthTokenRefreshError,
  type TokenResponse,
} from '@/modules/cloud-account/services/GoogleAPIService';
import { CloudAccountRefreshService } from '@/modules/cloud-account/services/CloudAccountRefreshService';
import { CloudAccountHealthService } from '@/modules/cloud-account/services/CloudAccountHealthService';
import type { CloudAccountWriteGuard } from '@/modules/cloud-account/persistence/cloudHandler';
import {
  getLocalAcceptanceConfiguration,
  LOCAL_ACCEPTANCE_PROXY_URL,
  stopLocalAcceptanceAfter429,
} from '@/server/gateway/common/local-acceptance-guard';

export const ACCOUNT_LEASE_ACCOUNT_STORE = Symbol('ACCOUNT_LEASE_ACCOUNT_STORE');
export const ACCOUNT_LEASE_UPSTREAM = Symbol('ACCOUNT_LEASE_UPSTREAM');

export interface AccountLeaseAccountStore {
  assertCurrentAccount?(accountId: string, guard: CloudAccountWriteGuard): void;
  getAccounts(): Promise<CloudAccount[]>;
  getAccount(accountId: string): Promise<CloudAccount | undefined>;
  updateToken(
    accountId: string,
    token: CloudAccount['token'],
    guard?: CloudAccountWriteGuard,
  ): Promise<void>;
  compareAndUpdateToken(
    accountId: string,
    expected: CloudAccount['token'],
    token: CloudAccount['token'],
    guard?: CloudAccountWriteGuard,
  ): Promise<boolean>;
  updateQuota(
    accountId: string,
    quota: CloudQuotaData,
    guard?: CloudAccountWriteGuard,
  ): Promise<void>;
  mutateHealth(
    accountId: string,
    mutation: (health: CloudAccount['health']) => CloudAccount['health'],
    guard?: CloudAccountWriteGuard,
  ): Promise<CloudAccount['health']>;
  setAccountStatus?(
    accountId: string,
    status: CloudAccount['status'],
    reason?: string | null,
  ): Promise<void>;
}

export interface AccountLeaseUpstream {
  fetchQuota(
    accessToken: string,
    proxyUrl?: string,
    signal?: AbortSignal,
    projectId?: string,
  ): Promise<CloudQuotaData>;
  refreshAccessToken(
    accountId: string,
    refreshToken: string,
    proxyUrl?: string,
    oauthClientKey?: string,
    health?: CloudAccount['health'],
    execution?: { signal: AbortSignal; assertCurrent: () => void },
  ): Promise<TokenResponse>;
  fetchProjectId(
    accessToken: string,
    proxyUrl?: string,
    signal?: AbortSignal,
  ): Promise<string | null>;
  normalizeRefreshedOAuthClientKey(
    currentToken: { oauth_client_key?: string; project_id?: string },
    refreshedClientKey?: string,
  ): string | undefined;
}

function localAcceptanceProxyUrl(proxyUrl?: string): string | undefined {
  return getLocalAcceptanceConfiguration() ? LOCAL_ACCEPTANCE_PROXY_URL : proxyUrl;
}

function stopAcceptanceOn429<T>(request: Promise<T>): Promise<T> {
  return request.catch((error: unknown) => {
    const acceptance = getLocalAcceptanceConfiguration();
    const status =
      error instanceof GoogleApiHttpError || error instanceof OAuthTokenRefreshError
        ? error.status
        : undefined;
    if (acceptance && status === 429) {
      stopLocalAcceptanceAfter429();
    }
    throw error;
  });
}

export const cloudAccountStoreAdapter: AccountLeaseAccountStore = {
  assertCurrentAccount: (accountId, guard) =>
    CloudAccountRepo.assertCurrentAccount(accountId, guard),
  getAccounts: () => CloudAccountRepo.getAccounts(),
  getAccount: (accountId) => CloudAccountRepo.getAccount(accountId),
  updateToken: (accountId, token, guard) => CloudAccountRepo.updateToken(accountId, token, guard),
  compareAndUpdateToken: (accountId, expected, token, guard) =>
    guard
      ? CloudAccountRepo.compareAndUpdateToken(accountId, expected, token, guard, true)
      : CloudAccountRepo.compareAndUpdateToken(accountId, expected, token),
  updateQuota: (accountId, quota, guard) => CloudAccountRepo.updateQuota(accountId, quota, guard),
  mutateHealth: (accountId, mutation, guard) =>
    CloudAccountHealthService.mutateHealth(
      accountId,
      mutation,
      guard ? { assertAccount: guard } : undefined,
    ),
  setAccountStatus: (accountId, status, reason) =>
    CloudAccountRepo.setAccountStatus(accountId, status, reason),
};

export const googleAccountLeaseUpstreamAdapter: AccountLeaseUpstream = {
  fetchQuota: (accessToken, proxyUrl, signal, projectId) => {
    const acceptance = getLocalAcceptanceConfiguration();
    const request = acceptance
      ? GoogleAPIService.fetchQuota(
          accessToken,
          LOCAL_ACCEPTANCE_PROXY_URL,
          signal,
          { stopOn429: true },
          projectId,
        )
      : GoogleAPIService.fetchQuota(accessToken, proxyUrl, signal, undefined, projectId);
    return stopAcceptanceOn429(request);
  },
  refreshAccessToken: (accountId, refreshToken, proxyUrl, oauthClientKey, health, execution) =>
    stopAcceptanceOn429(
      CloudAccountRefreshService.refreshAccessToken({
        accountId,
        refreshToken,
        proxyUrl: localAcceptanceProxyUrl(proxyUrl),
        oauthClientKey,
        health,
        ...execution,
      }),
    ),
  fetchProjectId: (accessToken, proxyUrl, signal) => {
    const acceptance = getLocalAcceptanceConfiguration();
    if (acceptance) {
      return stopAcceptanceOn429(
        GoogleAPIService.fetchProjectId(accessToken, LOCAL_ACCEPTANCE_PROXY_URL, signal, {
          stopOn429: true,
        }),
      );
    }
    const request = signal
      ? GoogleAPIService.fetchProjectId(accessToken, proxyUrl, signal)
      : proxyUrl
        ? GoogleAPIService.fetchProjectId(accessToken, proxyUrl)
        : GoogleAPIService.fetchProjectId(accessToken);
    return stopAcceptanceOn429(request);
  },
  normalizeRefreshedOAuthClientKey: (currentToken, refreshedClientKey) =>
    GoogleAPIService.normalizeRefreshedOAuthClientKey(currentToken, refreshedClientKey),
};
