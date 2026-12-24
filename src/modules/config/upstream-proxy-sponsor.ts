export const UPSTREAM_PROXY_SPONSOR_CODE = 'AGMANAGER30';
export const FLEWIP_SPONSOR_CODE = 'FLEWIP';

const SPONSOR_URL = 'https://proxylane.dev/go/agm-app';
const SPONSOR_URL_ZH = 'https://proxylane.dev/go/agm-app-zh';
const FLEWIP_URL =
  'https://flewip.com/?utm_source=antigravitymanager&utm_medium=referral&utm_campaign=antigravitymanager';

/** Exact destinations the main process may open for the sponsored hint. */
export const UPSTREAM_PROXY_SPONSOR_URLS: readonly string[] = [
  SPONSOR_URL,
  SPONSOR_URL_ZH,
  FLEWIP_URL,
];

export function getUpstreamProxySponsorUrl(language: string | undefined): string {
  return language?.toLowerCase().startsWith('zh') ? SPONSOR_URL_ZH : SPONSOR_URL;
}

export function getFlewipSponsorUrl(): string {
  return FLEWIP_URL;
}
