export const UPSTREAM_PROXY_SPONSOR_CODE = 'AGMANAGER30';

const SPONSOR_URL = 'https://proxylane.dev/go/agm-app';
const SPONSOR_URL_ZH = 'https://proxylane.dev/go/agm-app-zh';

/** Exact destinations the main process may open for the sponsored hint. */
export const UPSTREAM_PROXY_SPONSOR_URLS: readonly string[] = [SPONSOR_URL, SPONSOR_URL_ZH];

export function getUpstreamProxySponsorUrl(language: string | undefined): string {
  return language?.toLowerCase().startsWith('zh') ? SPONSOR_URL_ZH : SPONSOR_URL;
}
