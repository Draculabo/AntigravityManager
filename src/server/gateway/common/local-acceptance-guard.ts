import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { AxiosProxyConfig } from 'axios';

export const LOCAL_ACCEPTANCE_MODE_ENV = 'AGM_LOCAL_ACCEPTANCE_MODE';
export const LOCAL_ACCEPTANCE_ACCOUNT_ID_ENV = 'AGM_LOCAL_ACCEPTANCE_ACCOUNT_ID';
export const LOCAL_ACCEPTANCE_PROXY_URL_ENV = 'AGM_LOCAL_ACCEPTANCE_PROXY_URL';
export const LOCAL_ACCEPTANCE_CA_CERT_PATH_ENV = 'AGM_LOCAL_ACCEPTANCE_CA_CERT_PATH';
export const LOCAL_ACCEPTANCE_PROXY_URL = 'http://127.0.0.1:9091';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface LocalAcceptanceConfiguration {
  accountId: string;
  caCertPath: string;
  proxy: AxiosProxyConfig;
}

export function parseLocalAcceptanceConfiguration(
  env: NodeJS.ProcessEnv,
): LocalAcceptanceConfiguration | null {
  const enabled = env[LOCAL_ACCEPTANCE_MODE_ENV]?.trim().toLowerCase();
  if (enabled !== '1' && enabled !== 'true') {
    return null;
  }

  const accountId = env[LOCAL_ACCEPTANCE_ACCOUNT_ID_ENV]?.trim();
  if (!accountId || !UUID_PATTERN.test(accountId)) {
    throw new Error('Local acceptance requires a valid account ID');
  }

  const proxyUrl = env[LOCAL_ACCEPTANCE_PROXY_URL_ENV]?.trim();
  if (proxyUrl !== LOCAL_ACCEPTANCE_PROXY_URL) {
    throw new Error('Local acceptance requires the configured Proxyman loopback proxy');
  }

  const caCertPath = env[LOCAL_ACCEPTANCE_CA_CERT_PATH_ENV]?.trim();
  const extraCaCertPath = env.NODE_EXTRA_CA_CERTS?.trim();
  if (
    !caCertPath ||
    !isAbsolute(caCertPath) ||
    !extraCaCertPath ||
    resolve(caCertPath) !== resolve(extraCaCertPath) ||
    !existsSync(caCertPath)
  ) {
    throw new Error('Local acceptance requires the Proxyman CA in Node TLS trust');
  }

  return {
    accountId,
    caCertPath,
    proxy: { host: '127.0.0.1', port: 9091, protocol: 'http' },
  };
}

export class LocalAcceptanceGuard {
  private stopped = false;

  constructor(private readonly env: NodeJS.ProcessEnv) {}

  configuration(): LocalAcceptanceConfiguration | null {
    return parseLocalAcceptanceConfiguration(this.env);
  }

  isStopped(): boolean {
    return this.configuration() !== null && this.stopped;
  }

  stopAfter429(): void {
    if (this.configuration() !== null) {
      this.stopped = true;
    }
  }
}

const processGuard = new LocalAcceptanceGuard(process.env);

export function getLocalAcceptanceConfiguration(): LocalAcceptanceConfiguration | null {
  return processGuard.configuration();
}

export function isLocalAcceptanceStopped(): boolean {
  return processGuard.isStopped();
}

export function stopLocalAcceptanceAfter429(): void {
  processGuard.stopAfter429();
}
