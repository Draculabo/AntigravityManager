import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockAxiosRequests, type MockHttpRequestOptions } from '../helpers/mock-axios-request';

describe('quota project selection', () => {
  let GoogleAPIService: typeof import('@/modules/cloud-account/services/GoogleAPIService').GoogleAPIService;

  beforeEach(async () => {
    ({ GoogleAPIService } = await import('@/modules/cloud-account/services/GoogleAPIService'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('does not silently query a different project after an explicit project is denied', async () => {
    const transport = vi.fn(async (url: string, _options: MockHttpRequestOptions) => {
      const data = url.includes('loadCodeAssist')
        ? { cloudaicompanionProject: 'discovered-project' }
        : {
            error: {
              code: 403,
              status: 'PERMISSION_DENIED',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                  domain: 'googleapis.com',
                  reason: 'USER_PROJECT_DENIED',
                  metadata: { consumer: 'projects/configured-project' },
                },
              ],
            },
          };
      return { status: url.includes('loadCodeAssist') ? 200 : 403, json: async () => data };
    });
    mockAxiosRequests(transport);
    await expect(
      GoogleAPIService.fetchQuota(
        'fixture-token',
        undefined,
        undefined,
        undefined,
        'configured-project',
      ),
    ).rejects.toThrow('FORBIDDEN');
    expect(
      transport.mock.calls
        .filter(([url]) => url.includes('fetchAvailableModels'))
        .map(([, options]) => JSON.parse(String(options.body))),
    ).toEqual([{ project: 'configured-project' }]);
  });

  it.each([
    ['configured-paygo-project', 'configured-paygo-project'],
    [undefined, 'discovered-project'],
  ])('uses configured project %s or the discovered project', async (configured, expected) => {
    const transport = vi.fn(async (url: string, _options: MockHttpRequestOptions) => {
      const data = url.includes('loadCodeAssist')
        ? { cloudaicompanionProject: 'discovered-project', paidTier: { id: 'gcp_ge_paygo_tier' } }
        : url.includes('fetchAvailableModels')
          ? { models: {} }
          : { groups: [] };
      return { status: 200, json: async () => data };
    });
    mockAxiosRequests(transport);
    const quota = await GoogleAPIService.fetchQuota(
      'fixture-token',
      undefined,
      undefined,
      undefined,
      configured,
    );
    expect(quota.subscription_tier).toBe('enterprise');
    const quotaCalls = transport.mock.calls.filter(([url]) => !url.includes('loadCodeAssist'));
    expect(quotaCalls.map(([, options]) => JSON.parse(String(options.body)))).toEqual([
      { project: expected },
      { project: expected },
    ]);
  });
});
