import { ProxyAccountUnavailableError } from '@/server/gateway/common/exceptions/proxy-account-unavailable.exception';
import axios from 'axios';
import { afterEach, expect, it, vi } from 'vitest';
import { GeminiClient } from '@/server/gateway/modules/gemini/gemini-client.service';
import { Upstream4xxCaptureService } from '@/server/gateway/common/upstream-4xx-capture.service';
import type { GeminiInternalRequest } from '@/modules/proxy-gateway/antigravity/types';

const thinkingError = 'Thinking may not be enabled when tool_choice forces tool use';
const schemaError = 'tool_choice: type "tool" and "any" are not supported for this model.';
const schema = { type: 'OBJECT', properties: { name: { type: 'STRING' } } };
function reject(message: string) {
  return new axios.AxiosError(message, undefined, undefined, undefined, {
    status: 400,
    statusText: 'Bad Request',
    headers: {},
    config: { headers: new axios.AxiosHeaders() },
    data: { error: { message, status: 'INVALID_ARGUMENT' } },
  });
}
function fixture() {
  vi.stubEnv('PROXY_CONTEXT_CACHE_ENABLED', 'false');
  vi.stubEnv('PROXY_INTERNAL_BASE_URLS', 'https://example.test');
  const client = new GeminiClient(new Upstream4xxCaptureService());
  const body: GeminiInternalRequest = {
    model: 'claude-sonnet-4-6',
    project: 'fixture',
    requestId: 'test',
    userAgent: 'fixture',
    request: {
      contents: [{ role: 'user', parts: [{ text: 'List the name.' }] }],
      generationConfig: {
        responseSchema: schema,
        responseMimeType: 'application/json',
        thinkingConfig: { includeThoughts: true, thinkingBudget: 1024 },
        temperature: 0.25,
      },
    },
  };
  const post = vi.spyOn(axios, 'post').mockResolvedValue({ status: 200, data: { candidates: [] } });
  return {
    body,
    post,
    send: (admitTextSend?: () => void) =>
      client.generateInternal(body, 'fixture', undefined, undefined, undefined, { admitTextSend }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('stops a physical retry at the local RPM limit and preserves its retry delay', async () => {
  const { post, send } = fixture();
  const saturated = new ProxyAccountUnavailableError({ status: 429, retryAfterSeconds: 42 });
  const admit = vi
    .fn<() => void>(() => {
      throw saturated;
    })
    .mockImplementationOnce(() => {});
  post.mockRejectedValueOnce(reject(schemaError));
  await expect(send(admit)).rejects.toBe(saturated);
  expect(admit).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledTimes(1);
});

it('repairs two distinct provider errors on the same transport without mutating the source', async () => {
  const { body, post, send } = fixture();
  const original = structuredClone(body);
  post.mockRejectedValueOnce(reject(schemaError)).mockRejectedValueOnce(reject(thinkingError));
  await send();
  const wire = post.mock.calls.map(([, data]): unknown => JSON.parse(String(data)));
  expect(post).toHaveBeenCalledTimes(3);
  expect(new Set(post.mock.calls.map(([url]) => url)).size).toBe(1);
  expect(wire[0]).toMatchObject({
    request: { generationConfig: original.request.generationConfig },
  });
  const contents = [
    {
      role: 'user',
      parts: [
        { text: 'List the name.' },
        { text: 'Return only JSON matching the following schema:\n' + JSON.stringify(schema) },
      ],
    },
  ];
  expect(wire[1]).toMatchObject({
    request: {
      contents,
      generationConfig: { thinkingConfig: original.request.generationConfig?.thinkingConfig },
    },
  });
  expect(wire[1]).not.toHaveProperty('request.generationConfig.responseSchema');
  expect(wire[1]).not.toHaveProperty('request.generationConfig.responseMimeType');
  expect(wire[2]).toMatchObject({
    request: { contents, generationConfig: { temperature: 0.25 } },
  });
  expect(wire[2]).not.toHaveProperty('request.generationConfig.thinkingConfig');
  expect(body).toEqual(original);
});

it.each([
  [schemaError, 2],
  [thinkingError, 2],
  ['Invalid schema field', 1],
] as const)('bounds retries for %s', async (message, sends) => {
  const { post, send } = fixture();
  post.mockRejectedValue(reject(message));
  await expect(send()).rejects.toMatchObject({ status: 400 });
  expect(post).toHaveBeenCalledTimes(sends);
});
