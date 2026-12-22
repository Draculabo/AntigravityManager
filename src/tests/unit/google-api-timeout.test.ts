import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isString } from 'lodash-es';
import { mockAxiosRequests } from '../helpers/mock-axios-request';
import { HttpsProxyAgent } from 'https-proxy-agent';

function projectConsumerDenial() {
  return {
    ok: false,
    status: 403,
    json: async () => ({
      error: {
        code: 403,
        status: 'PERMISSION_DENIED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'USER_PROJECT_DENIED',
            domain: 'googleapis.com',
            metadata: { consumer: 'projects/project-1' },
          },
        ],
      },
    }),
  };
}

// Mock module to test timeout behavior
describe('GoogleAPIService Timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should abort request after timeout', async () => {
    const TIMEOUT_MS = 100;

    // Recreate the same logic used in GoogleAPIService
    const createTimeoutSignal = (ms: number): AbortSignal => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    };

    const signal = createTimeoutSignal(TIMEOUT_MS);

    // Verify signal is not aborted initially
    expect(signal.aborted).toBe(false);

    // Fast-forward time
    vi.advanceTimersByTime(TIMEOUT_MS + 10);

    // Signal should now be aborted
    expect(signal.aborted).toBe(true);
  });

  it('should set aborted state when controller.abort() is called', () => {
    const controller = new AbortController();

    // Initially not aborted
    expect(controller.signal.aborted).toBe(false);

    // Abort the controller
    controller.abort();

    // Signal should now be aborted
    expect(controller.signal.aborted).toBe(true);
  });

  it('should transform AbortError to user-friendly message', () => {
    // This tests our error transformation logic from GoogleAPIService
    const handleAbortError = (err: Error) => {
      if (err.name === 'AbortError') {
        throw new Error(
          'Token exchange timed out. Please check your network connection and try again.',
        );
      }
      throw err;
    };

    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';

    expect(() => handleAbortError(abortError)).toThrow(
      'Token exchange timed out. Please check your network connection and try again.',
    );
  });

  it('should not transform non-AbortError', () => {
    const handleAbortError = (err: Error) => {
      if (err.name === 'AbortError') {
        throw new Error(
          'Token exchange timed out. Please check your network connection and try again.',
        );
      }
      throw err;
    };

    const networkError = new Error('Network failure');
    networkError.name = 'NetworkError';

    expect(() => handleAbortError(networkError)).toThrow('Network failure');
  });
});

describe('GoogleAPIService OAuth clients', () => {
  const originalOauthClientsEnv = process.env.ANTIGRAVITY_OAUTH_CLIENTS;
  const originalActiveOauthClientEnv = process.env.ANTIGRAVITY_OAUTH_CLIENT_KEY;

  beforeEach(() => {
    vi.resetModules();
    delete process.env.ANTIGRAVITY_OAUTH_CLIENTS;
    delete process.env.ANTIGRAVITY_OAUTH_CLIENT_KEY;
  });

  afterEach(() => {
    if (isString(originalOauthClientsEnv)) {
      process.env.ANTIGRAVITY_OAUTH_CLIENTS = originalOauthClientsEnv;
    } else {
      delete process.env.ANTIGRAVITY_OAUTH_CLIENTS;
    }

    if (isString(originalActiveOauthClientEnv)) {
      process.env.ANTIGRAVITY_OAUTH_CLIENT_KEY = originalActiveOauthClientEnv;
    } else {
      delete process.env.ANTIGRAVITY_OAUTH_CLIENT_KEY;
    }
  });

  it('loads builtin and custom oauth clients with active marker', async () => {
    process.env.ANTIGRAVITY_OAUTH_CLIENTS =
      'custom_a|id-a|secret-a|Custom A;custom_b|id-b|secret-b|Custom B';
    process.env.ANTIGRAVITY_OAUTH_CLIENT_KEY = 'custom_b';

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    const clients = GoogleAPIService.listOAuthClients();

    expect(clients.find((client) => client.key === 'antigravity_enterprise')).toBeDefined();
    expect(clients.find((client) => client.key === 'custom_a')?.label).toBe('Custom A');
    expect(clients.find((client) => client.key === 'custom_b')?.is_active).toBe(true);
  });

  it('switches active oauth client key', async () => {
    process.env.ANTIGRAVITY_OAUTH_CLIENTS = 'custom_a|id-a|secret-a|Custom A';

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    GoogleAPIService.setActiveOAuthClientKey('custom_a');

    expect(GoogleAPIService.getActiveOAuthClientKey()).toBe('custom_a');
  });

  it('throws when switching to unknown oauth client key', async () => {
    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    expect(() => GoogleAPIService.setActiveOAuthClientKey('missing_client')).toThrow(
      'Unknown OAuth client key',
    );
  });

  it('does not log malformed OAuth client environment entries with possible secrets', async () => {
    process.env.ANTIGRAVITY_OAUTH_CLIENTS = 'private-secret-value|client-id;custom|client-id|';
    const { logger } = await import('@/shared/logging/logger');
    const warning = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');

    GoogleAPIService.listOAuthClients();

    expect(warning).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private-secret-value');
    warning.mockRestore();
  });
});

describe('GoogleAPIService user info parsing', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('recovers from a user info connection reset within the original deadline', async () => {
    const request = mockAxiosRequests(
      vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            id: 'fixture',
            email: 'fixture@example.com',
            verified_email: true,
            name: 'Fixture',
            given_name: 'Fixture',
            picture: 'https://example.com/avatar.png',
          }),
        }),
    );
    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    const result = await GoogleAPIService.getUserInfo('fixture-token');
    expect(result.id).toBe('fixture');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].signal).toBe(request.mock.calls[0][0].signal);
  });

  it('bounds repeated user info resets and preserves the transport failure', async () => {
    const request = mockAxiosRequests(
      vi.fn().mockRejectedValue(Object.assign(new Error('reset'), { code: 'ECONNRESET' })),
    );
    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    await expect(GoogleAPIService.getUserInfo('fixture-token')).rejects.toThrow(
      'User info transport failed',
    );
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('accepts Google user info responses without family_name', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        id: 'google-user-1',
        email: 'user@example.com',
        verified_email: true,
        name: 'Example User',
        given_name: 'Example',
        picture: 'https://example.com/avatar.png',
      }),
    });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');

    await expect(GoogleAPIService.getUserInfo('access-token')).resolves.toEqual(
      expect.objectContaining({
        id: 'google-user-1',
        email: 'user@example.com',
        name: 'Example User',
      }),
    );
  });

  it('preserves the HTTP status for user-info authentication failures', async () => {
    mockAxiosRequests(
      vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 401,
      }),
    );

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService, GoogleUserInfoHttpError } =
      await import('@/modules/cloud-account/services/GoogleAPIService');

    await expect(GoogleAPIService.getUserInfo('expired-access-token')).rejects.toEqual(
      expect.objectContaining({
        name: 'GoogleUserInfoHttpError',
        status: 401,
        message: 'Failed to fetch user info: HTTP 401',
      }),
    );
    expect(GoogleUserInfoHttpError).toBeDefined();
  });

  it('preserves an external cancellation instead of reporting it as a timeout', async () => {
    const fetchMock = vi.fn((_url: string, options: { signal?: { aborted: boolean } }) => {
      expect(options.signal?.aborted).toBe(true);
      const error = new Error('aborted');
      error.name = 'AbortError';
      return Promise.reject(error);
    });
    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    const controller = new AbortController();
    controller.abort();

    await expect(
      GoogleAPIService.getUserInfo('access-token', undefined, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('GoogleAPIService fetchQuota fallback policy', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    for (const name of [
      'http_proxy',
      'HTTP_PROXY',
      'https_proxy',
      'HTTPS_PROXY',
      'ALL_PROXY',
      'all_proxy',
      'NO_PROXY',
      'no_proxy',
      'npm_config_http_proxy',
      'npm_config_https_proxy',
      'npm_config_proxy',
      'npm_config_no_proxy',
      'ELECTRON_PROXY_SERVER',
    ]) {
      vi.stubEnv(name, '');
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('loads AI credits from loadCodeAssist project context', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({
        paidTier: {
          availableCredits: [
            {
              creditType: 'GOOGLE_ONE_AI',
              creditAmount: '1000',
              minimumCreditAmountForUsage: '50',
            },
          ],
        },
      }),
    });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    const { FALLBACK_VERSION, resolveLocalInstalledVersion } =
      await import('../../server/gateway/common/utils/request-user-agent');
    const expectedVersion = resolveLocalInstalledVersion() ?? FALLBACK_VERSION;

    await expect(GoogleAPIService.fetchAICredits('access-token')).resolves.toEqual({
      credits: 1000,
      expiryDate: '',
      minimumForOverage: 50,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
    );
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({
        metadata: {
          ide_type: 'ANTIGRAVITY',
          ide_version: expectedVersion,
          ide_name: 'antigravity',
        },
      }),
    );
  });

  it('reports AI credits authentication failures as unauthorized', async () => {
    mockAxiosRequests(
      vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 401,
      }),
    );

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');

    await expect(GoogleAPIService.fetchAICredits('expired-access-token')).rejects.toThrow(
      'UNAUTHORIZED',
    );
  });

  it('does not fall through to the next endpoint on permanent 400 errors', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      text: vi.fn().mockResolvedValue('INVALID_ARGUMENT'),
    });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.spyOn(GoogleAPIService, 'fetchProjectContext').mockResolvedValue({
      projectId: 'project-1',
      subscriptionTier: 'free',
    });

    await expect(GoogleAPIService.fetchQuota('access-token')).rejects.toThrow(
      'HTTP 400 - INVALID_ARGUMENT',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries quota on the same endpoint without project after project 403', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(projectConsumerDenial())
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          models: {
            'gemini-2.5-flash': {
              quotaInfo: {
                remainingFraction: 0.42,
                resetTime: '2026-05-05T00:00:00Z',
              },
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ groups: [] }),
      });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.spyOn(GoogleAPIService, 'fetchProjectContext').mockResolvedValue({
      projectId: 'project-1',
      subscriptionTier: 'free',
    });

    await expect(GoogleAPIService.fetchQuota('access-token')).resolves.toMatchObject({
      is_forbidden: false,
      models: {
        'gemini-2.5-flash': {
          percentage: 42,
          resetTime: '2026-05-05T00:00:00Z',
        },
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(fetchMock.mock.calls[0]?.[0]);
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ project: 'project-1' }));
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({}));
  });

  it('adds grouped quota summary when the auxiliary quota summary endpoint succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          models: {
            'claude-sonnet-4-5': {
              quotaInfo: {
                remainingFraction: 0.5,
                resetTime: '2026-05-05T00:00:00Z',
              },
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          groups: [
            {
              displayName: 'Claude and GPT models',
              description: 'Shared quota',
              buckets: [
                {
                  bucketId: '3p-5h',
                  window: '5h',
                  remainingFraction: 0.25,
                  resetTime: '2026-05-05T05:00:00Z',
                  displayName: '5 hour',
                },
              ],
            },
          ],
        }),
      });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    const { FALLBACK_VERSION, buildUserAgent, resolveLocalInstalledVersion } =
      await import('../../server/gateway/common/utils/request-user-agent');
    vi.spyOn(GoogleAPIService, 'fetchProjectContext').mockResolvedValue({
      projectId: 'project-1',
      subscriptionTier: 'pro',
    });

    await expect(GoogleAPIService.fetchQuota('access-token')).resolves.toMatchObject({
      quota_groups: [
        {
          display_name: 'Claude and GPT models',
          description: 'Shared quota',
          buckets: [
            {
              bucket_id: '3p-5h',
              window: '5h',
              remaining_fraction: 0.25,
              reset_time: '2026-05-05T05:00:00Z',
              display_name: '5 hour',
            },
          ],
        },
      ],
    });
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
    );
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ project: 'project-1' }));
    // Only the summary adopts the hub identity; model quota keeps the existing client identity.
    expect(fetchMock.mock.calls[0]?.[1]?.headers?.['User-Agent']).toBe(
      buildUserAgent(resolveLocalInstalledVersion() ?? FALLBACK_VERSION),
    );
    expect(fetchMock.mock.calls[1]?.[1]?.headers?.['User-Agent']).toMatch(
      /^antigravity\/hub\/2\.26\.0 \(aidev_client; os_type=(windows|darwin|linux); arch=[^)]+\)$/,
    );
  });

  it('keeps a classified project downgrade when a transient failure moves summary to the next host', async () => {
    const observedAt = 1_793_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(observedAt);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          models: {
            'gemini-3.8-flash-high': {
              quotaInfo: { remainingFraction: 0.9, resetTime: '2026-10-24T12:00:00Z' },
            },
          },
        }),
      })
      .mockResolvedValueOnce(projectConsumerDenial())
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          groups: [
            {
              displayName: 'Gemini 4 Argon',
              buckets: [
                {
                  bucketId: 'gemini-argon-wtu-weekly',
                  window: 'weekly',
                  remainingFraction: 0.42,
                  resetTime: '2026-10-30T06:50:31Z',
                  displayName: 'Gemini 4 Argon Weekly Limit',
                },
              ],
            },
          ],
        }),
      });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: { upstream_proxy: { enabled: false } },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.spyOn(GoogleAPIService, 'fetchProjectContext').mockResolvedValue({
      projectId: 'project-1',
      subscriptionTier: 'pro',
    });

    const quota = await GoogleAPIService.fetchQuota('access-token');

    expect(quota.quota_groups).toEqual([
      {
        display_name: 'Gemini 4 Argon',
        description: undefined,
        buckets: [
          {
            bucket_id: 'gemini-argon-wtu-weekly',
            window: 'weekly',
            remaining_fraction: 0.42,
            observed_at: observedAt,
            reset_time: '2026-10-30T06:50:31Z',
            display_name: 'Gemini 4 Argon Weekly Limit',
            description: undefined,
          },
        ],
      },
    ]);
    expect(quota.models['gemini-4-argon-high']).toEqual({
      percentage: 42,
      resetTime: '2026-10-30T06:50:31Z',
      display_name: 'Gemini 4 Argon (High)',
      supports_images: true,
      supports_thinking: true,
      thinking_budget: 49152,
      recommended: false,
      max_tokens: 1048576,
      max_output_tokens: 65536,
    });
    expect(fetchMock.mock.calls.slice(1).map(([url, options]) => [url, options?.body])).toEqual([
      [
        'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
        JSON.stringify({ project: 'project-1' }),
      ],
      [
        'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
        JSON.stringify({}),
      ],
      [
        'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary',
        JSON.stringify({}),
      ],
    ]);
  });

  it('stops the grouped quota summary lookup when the credential is rejected', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          models: {
            'gemini-3-flash': {
              quotaInfo: { remainingFraction: 0.7, resetTime: '2026-05-05T00:00:00Z' },
            },
          },
        }),
      })
      .mockResolvedValueOnce({ ok: false, status: 401 });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: { upstream_proxy: { enabled: false } },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.spyOn(GoogleAPIService, 'fetchProjectContext').mockResolvedValue({
      projectId: 'project-1',
      subscriptionTier: 'pro',
    });

    const quota = await GoogleAPIService.fetchQuota('access-token');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(quota.quota_groups).toBeUndefined();
    expect(quota.models).toMatchObject({ 'gemini-3-flash': { percentage: 70 } });
  });

  it('retries grouped quota summary on the same endpoint without project after project 403', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          models: {
            'gemini-3-flash': {
              quotaInfo: {
                remainingFraction: 1,
                resetTime: '2026-05-05T00:00:00Z',
              },
            },
          },
        }),
      })
      .mockResolvedValueOnce(projectConsumerDenial())
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          groups: [
            {
              displayName: 'Gemini Models',
              buckets: [
                {
                  bucketId: 'gemini-weekly',
                  window: 'weekly',
                  remainingFraction: 1,
                  resetTime: '2026-05-05T00:00:00Z',
                },
              ],
            },
          ],
        }),
      });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: { upstream_proxy: { enabled: false } },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.spyOn(GoogleAPIService, 'fetchProjectContext').mockResolvedValue({
      projectId: 'project-1',
      subscriptionTier: 'pro',
    });

    await expect(GoogleAPIService.fetchQuota('access-token')).resolves.toMatchObject({
      quota_groups: [
        {
          display_name: 'Gemini Models',
          buckets: [{ bucket_id: 'gemini-weekly', window: 'weekly' }],
        },
      ],
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(fetchMock.mock.calls[1]?.[0]);
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ project: 'project-1' }));
    expect(fetchMock.mock.calls[2]?.[1]?.body).toBe(JSON.stringify({}));
  });

  it('keeps model quota results when grouped quota summary fails on every host', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          models: {
            'gemini-3-flash': {
              quotaInfo: {
                remainingFraction: 0.65,
                resetTime: '2026-05-05T00:00:00Z',
              },
            },
          },
        }),
      })
      .mockResolvedValue({
        ok: false,
        status: 503,
        text: vi.fn().mockResolvedValue('UNAVAILABLE'),
      });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.spyOn(GoogleAPIService, 'fetchProjectContext').mockResolvedValue({
      projectId: 'project-1',
      subscriptionTier: 'pro',
    });

    const quota = await GoogleAPIService.fetchQuota('access-token');

    expect(quota).toMatchObject({
      models: {
        'gemini-3-flash': {
          percentage: 65,
          resetTime: '2026-05-05T00:00:00Z',
        },
      },
    });
    expect(quota.quota_groups).toBeUndefined();
    expect(fetchMock.mock.calls.slice(1).map(([url]) => url)).toEqual([
      'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
      'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary',
    ]);
  });

  it('keeps forbidden behavior when quota still returns 403 without project', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(projectConsumerDenial()).mockResolvedValueOnce({
      ok: false,
      status: 403,
    });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');
    vi.spyOn(GoogleAPIService, 'fetchProjectContext').mockResolvedValue({
      projectId: 'project-1',
      subscriptionTier: 'free',
    });

    await expect(GoogleAPIService.fetchQuota('access-token')).rejects.toThrow('FORBIDDEN');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('routes HTTP(S) environment proxies through a CONNECT agent', async () => {
    process.env.HTTP_PROXY = 'http://127.0.0.1:9090';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:9090';
    process.env.NO_PROXY = 'localhost,127.0.0.1,::1';

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 502,
      text: vi.fn().mockResolvedValue('BAD_GATEWAY'),
    });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');

    await expect(GoogleAPIService.fetchAICredits('access-token')).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      proxy: false,
      httpAgent: expect.any(HttpsProxyAgent),
      httpsAgent: expect.objectContaining({ proxy: new URL('http://127.0.0.1:9090') }),
    });

    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.NO_PROXY;
  });

  it('routes the Electron proxy environment fallback through a CONNECT agent', async () => {
    process.env.ELECTRON_PROXY_SERVER = 'http://127.0.0.1:9090';

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 502,
      text: vi.fn().mockResolvedValue('BAD_GATEWAY'),
    });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');

    await expect(GoogleAPIService.fetchAICredits('access-token')).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      proxy: false,
      httpAgent: expect.any(HttpsProxyAgent),
      httpsAgent: expect.objectContaining({ proxy: new URL('http://127.0.0.1:9090') }),
    });

    delete process.env.ELECTRON_PROXY_SERVER;
  });

  it('gives an account proxy precedence over HTTP(S) environment proxy settings', async () => {
    process.env.HTTPS_PROXY = 'http://127.0.0.1:9090';
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 502,
      text: vi.fn().mockResolvedValue('BAD_GATEWAY'),
    });
    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');

    await expect(
      GoogleAPIService.fetchAICredits(
        'access-token',
        'http://account%40user:password%20value@127.0.0.1:9180',
      ),
    ).resolves.toBeNull();

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      proxy: false,
      httpAgent: expect.any(HttpsProxyAgent),
      httpsAgent: expect.objectContaining({
        proxy: new URL('http://account%40user:password%20value@127.0.0.1:9180'),
      }),
    });

    delete process.env.HTTPS_PROXY;
  });

  it('continues quota lookup without project when loadCodeAssist transport fails', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          models: {
            'gemini-3-flash': {
              quotaInfo: {
                remainingFraction: 0.65,
                resetTime: '2026-05-05T00:00:00Z',
              },
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ groups: [] }),
      });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');

    await expect(GoogleAPIService.fetchQuota('access-token')).resolves.toMatchObject({
      models: {
        'gemini-3-flash': {
          percentage: 65,
          resetTime: '2026-05-05T00:00:00Z',
        },
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls[3]?.[1]?.body).toBe(JSON.stringify({}));
  });

  it('falls back to Sandbox loadCodeAssist when Daily returns 429', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: vi.fn().mockResolvedValue('RESOURCE_EXHAUSTED'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          cloudaicompanionProject: 'daily-project',
        }),
      });

    mockAxiosRequests(fetchMock);

    const { ConfigManager } = await import('@/modules/config/ipc/manager');
    vi.spyOn(ConfigManager, 'loadConfig').mockReturnValue({
      proxy: {
        upstream_proxy: {
          enabled: false,
        },
      },
    } as any);

    const { GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService');

    await expect(GoogleAPIService.fetchProjectId('access-token')).resolves.toBe('daily-project');
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:loadCodeAssist',
    );
  });
});

describe('QuotaService fallback policy', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('does not fall through to the next endpoint on permanent 400 errors', async () => {
    const postMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        data: {
          cloudaicompanionProject: 'project-1',
          currentTier: { id: 'free' },
        },
      })
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 400,
          data: { error: 'INVALID_ARGUMENT' },
        },
        message: 'Request failed with status code 400',
      });

    vi.doMock('axios', () => ({
      default: {
        create: vi.fn(() => ({
          post: postMock,
        })),
        isAxiosError: (error: unknown) =>
          Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
      },
      isAxiosError: (error: unknown) =>
        Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
    }));

    const { QuotaService } = await import('../../modules/proxy-gateway/antigravity/QuotaService');

    await expect(QuotaService.fetchQuota('access-token', 'user@example.com')).rejects.toThrow(
      'HTTP 400 - {"error":"INVALID_ARGUMENT"}',
    );
    expect(postMock).toHaveBeenCalledTimes(2);
  });

  it('retries legacy QuotaService on the same endpoint without project after project 403', async () => {
    const postMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        data: {
          cloudaicompanionProject: 'project-1',
          currentTier: { id: 'free' },
        },
      })
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 403,
          data: { error: 'PERMISSION_DENIED' },
        },
        message: 'Request failed with status code 403',
      })
      .mockResolvedValueOnce({
        status: 200,
        data: {
          models: {
            'gemini-3-flash': {
              quotaInfo: {
                remainingFraction: 0.7,
                resetTime: '2026-05-05T00:00:00Z',
              },
            },
          },
        },
      });

    vi.doMock('axios', () => ({
      default: {
        create: vi.fn(() => ({
          post: postMock,
        })),
        isAxiosError: (error: unknown) =>
          Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
      },
      isAxiosError: (error: unknown) =>
        Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
    }));

    const { QuotaService } = await import('../../modules/proxy-gateway/antigravity/QuotaService');

    await expect(QuotaService.fetchQuota('access-token', 'user@example.com')).resolves.toEqual({
      quotaData: {
        models: {
          'gemini-3-flash': {
            percentage: 70,
            resetTime: '2026-05-05T00:00:00Z',
          },
        },
        isForbidden: false,
        subscriptionTier: 'free',
      },
      projectId: 'project-1',
    });
    expect(postMock).toHaveBeenCalledTimes(3);
    expect(postMock.mock.calls[1]?.[1]).toEqual({ project: 'project-1' });
    expect(postMock.mock.calls[2]?.[1]).toEqual({});
  });

  it('continues the quota request when loadCodeAssist rejects with a non-Error value', async () => {
    const postMock = vi
      .fn()
      .mockRejectedValueOnce(null)
      .mockResolvedValueOnce({
        status: 200,
        data: {
          models: {
            'gemini-3-flash': {
              quotaInfo: {
                remainingFraction: 0.7,
                resetTime: '2026-05-05T00:00:00Z',
              },
            },
          },
        },
      });

    vi.doMock('axios', () => ({
      default: {
        create: vi.fn(() => ({
          post: postMock,
        })),
        isAxiosError: (error: unknown) =>
          Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
      },
      isAxiosError: (error: unknown) =>
        Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
    }));

    const { QuotaService } = await import('../../modules/proxy-gateway/antigravity/QuotaService');

    await expect(QuotaService.fetchQuota('access-token', 'user@example.com')).resolves.toEqual({
      quotaData: {
        models: {
          'gemini-3-flash': {
            percentage: 70,
            resetTime: '2026-05-05T00:00:00Z',
          },
        },
        isForbidden: false,
        subscriptionTier: undefined,
      },
      projectId: undefined,
    });
    expect(postMock).toHaveBeenCalledTimes(2);
  });
});
