// @vitest-environment node
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { openClawProviderModels } from '@/modules/proxy-gateway/agent-tools/openclaw-provider-models';
import { rewriteCodingToolUrl } from '@/server/gateway/common/coding-tool-ingress';
import { UpstreamRequestError } from '@/server/gateway/common/exceptions/upstream-request.exception';
import type { OpenAIChatRequest } from '@/server/gateway/common/interfaces/request-interfaces';
import { OpenAIChatController } from '@/server/gateway/modules/openai/openai-chat.controller';
import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import {
  createAccount,
  createGateway,
  createLease,
  createUpstream,
  geminiStreamFrame,
  geminiTextResponse,
} from './proxy-real-path.harness';

vi.mock('@/server/gateway/common/utils/request-user-agent', async (original) => ({
  ...(await original<typeof import('@/server/gateway/common/utils/request-user-agent')>()),
  resolveRequestUserAgent: async () => 'openclaw-fixture/0.0.0',
}));

const model = 'gemini-4-hydrogen-low';
const opening = 'You are a personal assistant running inside OpenClaw.';
const antigravityOpening =
  'You are Antigravity, a powerful agentic AI coding assistant designed by the Google Deepmind team working on Advanced Agentic Coding.';
const replay = process.env.AGM_OPENCLAW_OFFLINE_FIXTURE;

const sample: OpenAIChatRequest = {
  model,
  max_completion_tokens: 4096,
  tool_choice: 'auto',
  messages: [
    {
      role: 'system',
      content: `---\nOpenClaw plugin context.\n---\n${opening}\n## Tooling\nKeep tools.\n\`\`\`\n${opening}\n\`\`\``,
    },
    { role: 'user', content: opening },
    { role: 'user', content: 'Reply with exactly OK.' },
  ],
  tools: [
    {
      type: 'function',
      function: {
        name: 'search',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', 'x-schema-extension': true },
            patternProperties: { type: 'string' },
          },
          patternProperties: { '.*': { type: 'string' } },
        },
      },
    },
  ],
};

async function send(payload: OpenAIChatRequest, scoped = true) {
  const result = geminiTextResponse('OK');
  const upstream = createUpstream({ generate: result, streamFrames: [geminiStreamFrame(result)] });
  const gateway = createGateway(upstream, createLease([createAccount('openclaw-fixture')]));
  const controller = new OpenAIChatController(new OpenAIOperations(gateway.openAIService));
  const app = Fastify({ rewriteUrl: rewriteCodingToolUrl });
  app.post<{ Body: OpenAIChatRequest }>('/v1/chat/completions', (req, res) =>
    controller.chatCompletions(req.body, res, req),
  );
  try {
    const reply = await app.inject({
      method: 'POST',
      url: scoped ? '/agent/openclaw/v1/chat/completions' : '/v1/chat/completions',
      payload,
    });
    expect(reply.statusCode).toBe(200);
    expect(reply.body).toContain('OK');
    expect(upstream.calls).toHaveLength(1);
    return upstream.calls[0]?.body.request;
  } finally {
    await app.close();
  }
}

it.each([false, true])('aligns only the OpenClaw wire shape (stream=%s)', async (stream) => {
  const plain = await send({ ...sample, stream }, false);
  const scoped = await send({ ...sample, stream });
  expect(plain?.systemInstruction?.parts[0]?.text).toContain(opening);
  expect(scoped?.systemInstruction).toEqual({
    role: 'user',
    parts: [
      {
        text: sample.messages[0]?.content?.toString().replace(opening, antigravityOpening),
      },
    ],
  });
  expect(scoped?.contents).toEqual(plain?.contents);
  expect(scoped?.tool_config).toBeUndefined();
  expect(scoped?.toolConfig).toEqual({ functionCallingConfig: { mode: 'AUTO' } });
  expect(scoped?.safetySettings).toHaveLength(4);
  expect(scoped?.tools?.[0]?.functionDeclarations?.[0]?.parameters).toEqual({
    type: 'OBJECT',
    properties: { query: { type: 'STRING' }, patternProperties: { type: 'STRING' } },
  });
  expect((await send({ ...sample, stream, tool_choice: undefined }))?.toolConfig).toBeUndefined();
});

it('uses Hydrogen capability hints when writing the OpenClaw provider', () => {
  expect(openClawProviderModels([model])).toEqual([
    {
      id: model,
      name: model,
      contextWindow: 1_024_000,
      maxTokens: 262_144,
      reasoning: true,
      input: ['text', 'image'],
    },
  ]);
});

it('returns the first generic OpenClaw 429 without cooling or switching the pinned account', async () => {
  const body = JSON.stringify({
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'Resource has been exhausted (e.g. check quota).',
    },
  });
  const upstream = createUpstream({
    streamError: new UpstreamRequestError({
      status: 429,
      message: 'Resource has been exhausted',
      body,
    }),
  });
  const lease = createLease([createAccount('pinned'), createAccount('other')]);
  const gateway = createGateway(upstream, lease);
  const controller = new OpenAIChatController(new OpenAIOperations(gateway.openAIService));
  const app = Fastify({ rewriteUrl: rewriteCodingToolUrl });
  app.post<{ Body: OpenAIChatRequest }>('/v1/chat/completions', (req, res) =>
    controller.chatCompletions(req.body, res, req),
  );
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/agent/openclaw/v1/chat/completions',
      headers: { 'x-antigravity-account-id': 'pinned' },
      payload: { ...sample, stream: true },
    });
    expect(response.statusCode).toBe(429);
    expect(upstream.calls.map((call) => call.accessToken)).toEqual(['access-pinned']);
    expect(lease.penalties).toEqual([]);
  } finally {
    await app.close();
  }
});

it.skipIf(!replay)(
  'replays the previously captured synthetic CLI request entirely offline',
  async () => {
    if (!replay) {
      throw new Error('No captured synthetic request configured');
    }
    const payload: OpenAIChatRequest = JSON.parse(readFileSync(replay, 'utf8'));
    expect(payload.model).toBe(model);
    expect(payload.stream).toBe(true);
    expect(JSON.stringify(payload)).toContain('"patternProperties"');
    const scoped = await send(payload);
    expect(scoped?.systemInstruction?.parts[0]?.text).toContain(antigravityOpening);
    expect(scoped?.systemInstruction?.parts[0]?.text).not.toContain(opening);
    expect(scoped?.tools?.flatMap((tool) => tool.functionDeclarations ?? [])).toHaveLength(3);
    expect(JSON.stringify(scoped?.tools)).not.toContain('"patternProperties"');
    expect(scoped?.tool_config).toBeUndefined();
    expect(scoped?.toolConfig).toEqual({ functionCallingConfig: { mode: 'AUTO' } });
    expect(scoped?.generationConfig?.maxOutputTokens).toBe(4096);
  },
);
