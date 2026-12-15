// @vitest-environment node
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { OpenAIChatRequest } from '@/server/gateway/common/interfaces/request-interfaces';
import { rewriteCodingToolUrl } from '@/server/gateway/common/coding-tool-ingress';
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
  resolveRequestUserAgent: async () => 'hermes-prompt-fixture/0.0.0',
}));

function createHermesGateway() {
  const result = geminiTextResponse('OK');
  const upstream = createUpstream({
    generate: result,
    streamFrames: [geminiStreamFrame(result)],
  });
  const gateway = createGateway(upstream, createLease([createAccount('hermes-prompt-fixture')]));
  const controller = new OpenAIChatController(new OpenAIOperations(gateway.openAIService));
  const app = Fastify({ rewriteUrl: rewriteCodingToolUrl });
  app.post<{ Body: OpenAIChatRequest }>('/v1/chat/completions', (req, res) =>
    controller.chatCompletions(req.body, res, req),
  );
  return { app, upstream };
}

describe('Hermes compact system prompt over OpenAI Chat', () => {
  it.each([false, true])(
    'only replaces the opted-in system message (stream=%s)',
    async (stream) => {
      const { app, upstream } = createHermesGateway();
      const messages = [
        {
          role: 'system',
          content: 'You are Hermes Agent, built by Nous Research. Verbose synthetic context.',
        },
        { role: 'developer', content: 'Retain this separate instruction.' },
        { role: 'user', content: 'Reply with only OK.' },
      ];
      const body: OpenAIChatRequest = {
        model: 'gemini-3-flash',
        stream,
        messages,
        tools: ['todo', 'search', 'read_file'].map((name) => ({
          type: 'function',
          function: {
            name,
            description: `Use the ${name} tool.`,
            parameters: {
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query'],
            },
          },
        })),
      };
      const compactHeaders = { 'x-antigravity-hermes-prompt': 'compact' };
      try {
        for (const [url, headers, payload] of [
          ['/v1/chat/completions', {}, body],
          ['/agent/openclaw/v1/chat/completions', {}, body],
          ['/agent/hermes/v1/chat/completions', {}, body],
          [
            '/agent/hermes/v1/chat/completions',
            {},
            { ...body, tool_choice: { type: 'function', function: { name: 'read_file' } } },
          ],
          ['/agent/hermes/v1/chat/completions', {}, { ...body, tools: [], tool_choice: 'none' }],
          ['/agent/hermes/v1/chat/completions', compactHeaders, body],
          [
            '/agent/hermes/v1/chat/completions',
            compactHeaders,
            {
              ...body,
              messages: [
                { role: 'system', content: 'Generate a title for the current session.' },
                ...messages.slice(1),
              ],
            },
          ],
        ] as const) {
          const reply = await app.inject({
            method: 'POST',
            url,
            headers,
            payload,
          });
          expect(reply.statusCode).toBe(200);
          expect(reply.body).toContain('OK');
          if (stream) {
            expect(reply.body).toContain('data: [DONE]');
          }
        }
        const [normal, scoped, hermes, explicitHermes, disabledHermes, compact, auxiliary] =
          upstream.calls.map((call) => call.body.request);
        expect(upstream.calls).toHaveLength(7);
        expect(normal).toHaveProperty('toolConfig');
        expect(normal).toHaveProperty('tool_config');
        expect(hermes).not.toHaveProperty('toolConfig');
        expect(hermes).not.toHaveProperty('tool_config');
        expect(hermes?.tools).toEqual(normal?.tools);
        expect(explicitHermes?.toolConfig).toEqual({
          functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['read_file'] },
        });
        expect(explicitHermes).not.toHaveProperty('tool_config');
        expect(explicitHermes?.tools).toEqual(hermes?.tools);
        expect(disabledHermes?.toolConfig).toEqual({ functionCallingConfig: { mode: 'NONE' } });
        expect(disabledHermes).not.toHaveProperty('tool_config');
        expect(scoped?.systemInstruction?.parts).toEqual(normal?.systemInstruction?.parts);
        expect(scoped?.contents).toEqual(normal?.contents);
        expect(normal?.systemInstruction?.parts.map((part) => part.text).join('\n')).toContain(
          'Verbose synthetic context.',
        );
        const compactSystem = compact?.systemInstruction?.parts.map((part) => part.text).join('\n');
        expect(normal?.systemInstruction?.parts.map((part) => part.text).join('\n')).toContain(
          'You are Antigravity, a powerful agentic AI coding assistant designed by the Google Deepmind team working on Advanced Agentic Coding.',
        );
        expect(normal?.systemInstruction?.parts.map((part) => part.text).join('\n')).not.toContain(
          'You are Hermes Agent, built by Nous Research.',
        );
        expect(compactSystem).toContain('Answer briefly.');
        expect(compactSystem).toContain('Retain this separate instruction.');
        expect(compactSystem).not.toContain('Verbose synthetic context.');
        expect(auxiliary?.systemInstruction?.parts.map((part) => part.text).join('\n')).toContain(
          'Generate a title for the current session.',
        );
        expect(compact?.contents).toEqual(normal?.contents);
        expect(compact?.tools).toEqual(normal?.tools);
        expect(
          new Set(
            compact?.tools?.flatMap((tool) => tool.functionDeclarations?.map((item) => item.name)),
          ),
        ).toEqual(new Set(['todo', 'search', 'read_file']));
      } finally {
        await app.close();
      }
    },
  );
});

const capturedRequestFile = process.env.AGM_HERMES_OFFLINE_FIXTURE;
if (capturedRequestFile) {
  it('replays the captured Hermes tool request at the HTTP boundary', async () => {
    const raw = readFileSync(capturedRequestFile, 'utf8');
    const captured: OpenAIChatRequest = JSON.parse(raw);
    expect(captured).not.toHaveProperty('tool_choice');
    expect(captured.stream).toBe(true);
    const toolNames = captured.tools?.flatMap((tool) =>
      tool.function ? [tool.function.name] : [],
    );
    expect(toolNames).toContain('read_file');

    const { app, upstream } = createHermesGateway();
    try {
      const url = '/agent/hermes/v1/chat/completions';
      const headers = { 'content-type': 'application/json' };
      const original = await app.inject({ method: 'POST', url, headers, payload: raw });
      const explicit = await app.inject({
        method: 'POST',
        url,
        headers,
        payload: { ...captured, tool_choice: 'required' },
      });
      expect([original.statusCode, explicit.statusCode]).toEqual([200, 200]);
      expect(upstream.calls).toHaveLength(2);
      const [withoutChoice, withChoice] = upstream.calls.map((call) => call.body.request);
      expect(withoutChoice).not.toHaveProperty('toolConfig');
      expect(withoutChoice).not.toHaveProperty('tool_config');
      expect(withChoice?.toolConfig).toEqual({ functionCallingConfig: { mode: 'ANY' } });
      expect(withChoice).not.toHaveProperty('tool_config');
      expect(
        withoutChoice?.tools?.flatMap(
          (tool) => tool.functionDeclarations?.map(({ name }) => name) ?? [],
        ),
      ).toEqual(toolNames);
      expect(withChoice?.tools).toEqual(withoutChoice?.tools);
      expect(withChoice?.systemInstruction).toEqual(withoutChoice?.systemInstruction);
    } finally {
      await app.close();
    }
  });
}
