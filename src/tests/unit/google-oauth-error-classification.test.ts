import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GoogleAPIService,
  isClientMismatchError,
  OAuthTokenRefreshError,
} from '@/modules/cloud-account/services/GoogleAPIService';
import { OAuthClientRegistryService } from '@/modules/cloud-account/services/OAuthClientRegistryService';
import { ConfigManager } from '@/modules/config/ipc/manager';
import { mockAxiosRequests, type MockHttpRequestOptions } from '../helpers/mock-axios-request';

vi.mock('node:timers/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:timers/promises')>();
  const setTimeout = vi.fn(original.setTimeout);
  return { ...original, default: { ...original, setTimeout }, setTimeout };
});

afterEach(() => {
  vi.mocked(delay).mockReset();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Google OAuth client error classification', () => {
  it.each([
    ['invalid_client', '{"error":"invalid_client"}'],
    ['unauthorized_client', '{"error":"unauthorized_client"}'],
    ['deleted_client', '{"error":"deleted_client"}'],
    ['plain text invalid_client', 'OAuth error: invalid_client'],
  ])('retries another OAuth client for %s', (_label, responseBody) => {
    expect(isClientMismatchError(responseBody)).toBe(true);
  });

  it.each([
    [
      'invalid_grant',
      '{"error":"invalid_grant","error_description":"Token has been expired or revoked."}',
    ],
    ['invalid_request', '{"error":"invalid_request"}'],
    ['access_denied', '{"error":"access_denied"}'],
    ['org_internal', '{"error":"org_internal"}'],
    ['generic bad request', 'Bad Request'],
    ['generic forbidden', 'Forbidden'],
  ])('does not rotate OAuth clients for %s', (_label, responseBody) => {
    expect(isClientMismatchError(responseBody)).toBe(false);
  });

  it('retries invalid_grant once against the same client after 500ms', async () => {
    vi.useFakeTimers();
    vi.spyOn(OAuthClientRegistryService, 'getCandidateClients').mockReturnValue([
      { key: 'client-a', client_id: 'id', client_secret: 'secret', source: 'custom' },
    ] as never);
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response('{"error":"invalid_grant"}', {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
    );
    mockAxiosRequests(fetchMock);

    const refresh = GoogleAPIService.refreshAccessToken('refresh-token');
    const rejection = expect(refresh).rejects.toBeInstanceOf(OAuthTokenRefreshError);
    await vi.advanceTimersByTimeAsync(500);

    await rejection;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      new URLSearchParams(fetchMock.mock.calls[0]?.[1]?.body as URLSearchParams).get('client_id'),
    ).toBe('id');
    expect(
      new URLSearchParams(fetchMock.mock.calls[1]?.[1]?.body as URLSearchParams).get('client_id'),
    ).toBe('id');
  });

  it('keeps one proxy snapshot across the invalid_grant confirmation retry', async () => {
    vi.useFakeTimers();
    let proxyUrl = 'http://127.0.0.1:8080';
    vi.spyOn(ConfigManager, 'loadConfig').mockImplementation(
      () =>
        ({
          proxy: {
            upstream_proxy: {
              enabled: true,
              url: proxyUrl,
            },
          },
        }) as never,
    );
    vi.spyOn(OAuthClientRegistryService, 'getCandidateClients').mockReturnValue([
      { key: 'client-a', client_id: 'id', client_secret: 'secret', source: 'custom' },
    ] as never);
    const proxyHrefs: string[] = [];
    const fetchMock = vi.fn(async (_url: string, options: MockHttpRequestOptions) => {
      const agent = options.httpsAgent as { proxy?: URL } | undefined;
      proxyHrefs.push(agent?.proxy?.href ?? '');
      proxyUrl = 'http://127.0.0.1:9090';
      return new Response('{"error":"invalid_grant"}', {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    });
    mockAxiosRequests(fetchMock);

    const refresh = GoogleAPIService.refreshAccessToken('refresh-token');
    const rejection = expect(refresh).rejects.toBeInstanceOf(OAuthTokenRefreshError);
    await vi.advanceTimersByTimeAsync(500);
    await rejection;

    expect(proxyHrefs).toEqual(['http://127.0.0.1:8080/', 'http://127.0.0.1:8080/']);
  });

  it.each([
    { statuses: [429, 503, 400], calls: 3 },
    { statuses: [502, 502, 502], calls: 3 },
    { statuses: [400], calls: 1 },
    { statuses: [403], calls: 1 },
    { statuses: [0, 400], calls: 2 },
  ])('bounds transient authorization exchanges for $statuses', async ({ statuses, calls }) => {
    vi.spyOn(OAuthClientRegistryService, 'getCandidateClients').mockReturnValue([
      {
        key: 'fixture',
        client_id: 'id',
        client_secret: 'synthetic',
        label: 'Fixture',
        is_builtin: false,
      },
    ]);
    vi.mocked(delay).mockResolvedValue(undefined);
    let attempts = 0;
    const transport = vi.fn(async () => {
      const status = statuses[attempts];
      attempts++;
      if (status === 0) {
        throw Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
      }
      return new Response('{}', { status });
    });
    mockAxiosRequests(transport);
    const rejected = expect(
      GoogleAPIService.exchangeCode('fixture', undefined, 'fixture', 'fixture'),
    ).rejects.toThrow('Token exchange');
    await rejected;
    expect(attempts).toBe(calls);
    expect(vi.mocked(delay).mock.calls.map(([ms]) => ms)).toEqual([500, 1000].slice(0, calls - 1));
  });

  it('keeps one proxy snapshot while authorization exchange tries another OAuth client', async () => {
    let proxyUrl = 'http://127.0.0.1:8080';
    vi.spyOn(ConfigManager, 'loadConfig').mockImplementation(
      () =>
        ({
          proxy: {
            upstream_proxy: {
              enabled: true,
              url: proxyUrl,
            },
          },
        }) as never,
    );
    vi.spyOn(OAuthClientRegistryService, 'getCandidateClients').mockReturnValue([
      { key: 'client-a', client_id: 'id-a', client_secret: 'secret-a', source: 'custom' },
      { key: 'client-b', client_id: 'id-b', client_secret: 'secret-b', source: 'custom' },
    ] as never);
    const proxyHrefs: string[] = [];
    const fetchMock = vi.fn(async (_url: string, options: MockHttpRequestOptions) => {
      const agent = options.httpsAgent as { proxy?: URL } | undefined;
      proxyHrefs.push(agent?.proxy?.href ?? '');
      proxyUrl = 'http://127.0.0.1:9090';
      return new Response('{"error":"invalid_client"}', {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    });
    mockAxiosRequests(fetchMock);

    await expect(
      GoogleAPIService.exchangeCode('authorization-code', undefined, undefined, 'redirect-uri'),
    ).rejects.toThrow('Token exchange failed for all OAuth clients');

    expect(proxyHrefs).toEqual(['http://127.0.0.1:8080/', 'http://127.0.0.1:8080/']);
  });

  it('aborts immediately during the invalid_grant confirmation delay', async () => {
    vi.useFakeTimers();
    vi.spyOn(OAuthClientRegistryService, 'getCandidateClients').mockReturnValue([
      { key: 'client-a', client_id: 'id', client_secret: 'secret', source: 'custom' },
    ] as never);
    const fetchMock = vi.fn(
      async () =>
        new Response('{"error":"invalid_grant"}', {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
    );
    mockAxiosRequests(fetchMock);
    const controller = new AbortController();

    const refresh = GoogleAPIService.refreshAccessToken(
      'refresh-token',
      undefined,
      undefined,
      controller.signal,
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    controller.abort(new DOMException('Cancelled', 'AbortError'));

    await expect(refresh).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('does not retain the raw OAuth response body in the typed error message', async () => {
    vi.useFakeTimers();
    vi.spyOn(OAuthClientRegistryService, 'getCandidateClients').mockReturnValue([
      { key: 'client-a', client_id: 'id', client_secret: 'secret', source: 'custom' },
    ] as never);
    mockAxiosRequests(
      vi.fn(
        async () =>
          new Response(
            '{"error":"invalid_grant","error_description":"bounded description","secret":"do-not-log"}',
            { status: 400, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );

    const refresh = GoogleAPIService.refreshAccessToken('refresh-token').catch((error) => error);
    await vi.advanceTimersByTimeAsync(500);

    const error = await refresh;
    expect(error).toMatchObject({
      code: 'invalid_grant',
      description: 'bounded description',
    });
    expect(error).not.toHaveProperty('responseText');
    expect(error.message).not.toContain('do-not-log');
  });

  it('rejects a malformed successful token payload before it reaches account state', async () => {
    vi.spyOn(OAuthClientRegistryService, 'getCandidateClients').mockReturnValue([
      {
        key: 'client-a',
        label: 'Client A',
        client_id: 'id',
        client_secret: 'secret',
        is_builtin: false,
      },
    ]);
    mockAxiosRequests(
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'access-token',
          expires_in: 'not-a-number',
          token_type: 'Bearer',
        }),
      }),
    );

    await expect(GoogleAPIService.refreshAccessToken('refresh-token')).rejects.toThrow(
      'Received malformed OAuth token response from Google APIs',
    );
  });
});
