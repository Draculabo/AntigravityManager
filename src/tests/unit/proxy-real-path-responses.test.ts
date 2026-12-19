import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { Observable } from 'rxjs';
import { z } from 'zod';
import { PIXEL_PNG, PIXEL_GIF } from '../fixtures/image-content';

import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import { OpenAIResponsesSessionStore } from '@/server/gateway/modules/openai/responses/openai-responses-session.store';
import { proxyModelAvailabilityStore } from '@/server/gateway/shared/services/model-availability.service';
import {
  collect,
  createAccount,
  createGateway,
  createLease,
  createReply,
  createUpstream,
  geminiStreamFrame,
  geminiTextResponse,
} from './proxy-real-path.harness';

vi.mock(import('@/server/gateway/common/utils/request-user-agent'), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveRequestUserAgent: async () => 'antigravity-parity-harness/0.0.0',
}));

const responsesStreamEventSchema = z
  .object({ sequence_number: z.number().int(), type: z.string() })
  .passthrough();

function parseResponsesStreamEvents(text: string) {
  return text
    .split('\n')
    .filter((line) => line.startsWith('data: {'))
    .map((line) => responsesStreamEventSchema.parse(JSON.parse(line.slice(6))));
}

describe('real request path, Responses input compatibility', () => {
  afterEach(() => {
    proxyModelAvailabilityStore.clearAccount('acc-1');
    OpenAIResponsesSessionStore.clear();
  });

  it.each(['gemini-3-flash', 'claude-sonnet-4-6'])(
    'preserves Codex commentary alongside its call before the tool result on %s',
    async (model) => {
      const upstream = createUpstream({ generate: geminiTextResponse('ok') });
      const lease = createLease([createAccount('acc-1')]);
      const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
      const reply = createReply();
      const commentary = 'I am reading the project log.';

      await controller.responses(
        {
          model,
          stream: false,
          store: false,
          input: [
            { role: 'user', content: 'Summarize the log.' },
            { type: 'function_call', call_id: 'call_log', name: 'read_log', arguments: '{}' },
            {
              type: 'message',
              role: 'assistant',
              phase: 'commentary',
              content: [{ type: 'output_text', text: commentary }],
            },
            { type: 'function_call_output', call_id: 'call_log', output: 'All checks passed.' },
          ],
        },
        reply as never,
      );

      expect(reply.statusCode).toBe(200);
      expect(upstream.calls).toHaveLength(1);
      const contents = upstream.calls[0]?.body.request.contents ?? [];
      const callTurn = contents.findIndex((turn) => turn.parts.some((part) => part.functionCall));
      expect(callTurn).toBeGreaterThanOrEqual(0);
      expect(contents[callTurn]?.parts).toContainEqual({ text: commentary });
      expect(contents[callTurn + 1]?.parts).toEqual([
        expect.objectContaining({
          functionResponse: expect.objectContaining({ id: 'call_log', name: 'read_log' }),
        }),
      ]);
    },
  );

  it.each(['system input', 'instructions', 'custom opening'])(
    'preserves Codex rules and tools on the Gemini request with %s',
    async (source) => {
      const role =
        'You are a coding agent running in the Codex CLI, a terminal-based coding assistant.';
      const attribution = ' Codex CLI is an open source project led by OpenAI.';
      const guidance = ' You are expected to be precise, safe, and helpful.';
      const opening = role + attribution + guidance;
      const firstBlock =
        (source === 'custom opening' ? role + attribution + ' Follow the local role.' : opening) +
        '\n\nKeep the project rules.';
      const skillBlock = '# Skills\nUse the log-reading skill.';
      const ruleBlock = 'Only read the named log.';
      const message = (role: string, text: string) => ({
        type: 'message',
        role,
        content: [{ type: 'input_text', text }],
      });
      const upstream = createUpstream({ generate: geminiTextResponse('ok') });
      const lease = createLease([createAccount('acc-1')]);
      const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
      const reply = createReply();

      await controller.responses(
        {
          model: 'gemini-3-flash',
          ...(source === 'instructions' ? { instructions: firstBlock } : {}),
          input: [
            ...(source === 'instructions' ? [] : [message('system', firstBlock)]),
            message('developer', skillBlock),
            message('developer', ruleBlock),
            message('user', opening),
          ],
          tools: [{ type: 'function', name: 'read_log', parameters: { type: 'object' } }],
          stream: false,
          store: false,
        },
        reply as never,
      );

      const expectedFirstBlock =
        source === 'custom opening'
          ? firstBlock
          : 'You are a coding assistant.' + firstBlock.slice(role.length);
      expect(reply.statusCode).toBe(200);
      expect(upstream.calls).toHaveLength(1);
      expect(upstream.calls[0]?.body.request).toMatchObject({
        systemInstruction: {
          parts: [{ text: [expectedFirstBlock, skillBlock, ruleBlock].join('\n') }],
        },
        contents: [{ role: 'user', parts: [{ text: opening }] }],
        tools: [{ functionDeclarations: [{ name: 'read_log' }] }],
      });
    },
  );

  it.each(['direct', 'stream aggregation'])(
    'normalizes candidates, text blocks and absent usage via %s',
    async (path) => {
      const response = {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                { text: 'First ' },
                { text: 'Fixture reasoning.', thought: true },
                { text: 'answer.' },
              ],
            },
            finishReason: 'STOP',
          },
          {
            content: { role: 'model', parts: [{ text: 'Second candidate.' }] },
            finishReason: 'STOP',
          },
        ],
        modelVersion: 'gemini-3-flash',
      };
      const upstream = createUpstream({
        generate: path === 'direct' ? response : { candidates: [] },
        streamFrames: [geminiStreamFrame(response)],
      });
      const lease = createLease([createAccount('acc-1')]);
      const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
      const payload = {
        model: 'gemini-3-flash',
        input: 'Answer once.',
        stream: false,
        store: false,
      };
      const server = Fastify();
      server.post<{ Body: typeof payload }>('/v1/responses', (request, reply) =>
        controller.responses(request.body, reply, request),
      );
      const reply = await server
        .inject({ method: 'POST', url: '/v1/responses', payload })
        .finally(() => server.close());
      const body = reply.json<unknown>();

      const metadata = z
        .object({ id: z.string().min(1), created_at: z.number().int() })
        .parse(body);
      expect(reply.statusCode).toBe(200);
      expect(upstream.calls.map((call) => call.kind)).toEqual(
        path === 'direct' ? ['generate'] : ['generate', 'stream'],
      );
      expect(body).toEqual({
        id: metadata.id,
        created_at: metadata.created_at,
        model: 'gemini-3-flash',
        object: 'response',
        type: 'response',
        status: 'completed',
        error: null,
        incomplete_details: null,
        output: [
          {
            id: `reasoning_${metadata.id}`,
            type: 'reasoning',
            status: 'completed',
            summary: [{ type: 'summary_text', text: 'Fixture reasoning.' }],
          },
          {
            id: `msg_${metadata.id}`,
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: 'First answer.', annotations: [] }],
          },
        ],
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 0 },
        },
      });
    },
  );

  it('emits native reasoning summaries before final text through the streaming Responses path', async () => {
    const upstream = createUpstream({
      streamFrames: [
        geminiStreamFrame({
          candidates: [
            {
              content: { parts: [{ text: 'Inspecting ', thought: true }], role: 'model' },
            },
          ],
        }),
        geminiStreamFrame({
          candidates: [
            {
              content: {
                parts: [{ text: 'the route.', thought: true }, { text: 'Done.' }],
                role: 'model',
              },
              finishReason: 'STOP',
            },
          ],
          modelVersion: 'gemini-3-flash',
        }),
      ],
    });
    const lease = createLease([createAccount('acc-1')]);
    const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
    const reply = createReply();

    await controller.responses(
      { input: 'Answer once.', model: 'gemini-3-flash', stream: true },
      reply as never,
    );

    if (!(reply.body instanceof Observable)) {
      throw new Error('Expected a Responses stream');
    }
    const events = parseResponsesStreamEvents(await collect(reply.body));
    const reasoningAddedIndex = events.findIndex(
      (event) =>
        event.type === 'response.output_item.added' &&
        typeof event.item === 'object' &&
        event.item !== null &&
        !Array.isArray(event.item) &&
        Reflect.get(event.item, 'type') === 'reasoning',
    );
    const reasoningId = z
      .object({ item: z.object({ id: z.string().regex(/^rs_/), type: z.literal('reasoning') }) })
      .parse(events[reasoningAddedIndex]).item.id;
    const reasoningDoneIndex = events.findIndex(
      (event) =>
        event.type === 'response.output_item.done' &&
        typeof event.item === 'object' &&
        event.item !== null &&
        !Array.isArray(event.item) &&
        Reflect.get(event.item, 'id') === reasoningId,
    );
    const messageAddedIndex = events.findIndex(
      (event) =>
        event.type === 'response.output_item.added' &&
        typeof event.item === 'object' &&
        event.item !== null &&
        !Array.isArray(event.item) &&
        Reflect.get(event.item, 'type') === 'message',
    );
    const terminal = z
      .object({
        response: z.object({
          id: z.string(),
          output: z.array(z.object({ type: z.string() }).passthrough()),
          status: z.literal('completed'),
        }),
        type: z.literal('response.completed'),
      })
      .parse(events.at(-1));

    expect(events.map((event) => event.sequence_number)).toEqual(
      events.map((_event, index) => index),
    );
    expect(events[reasoningAddedIndex]).toMatchObject({
      item: { status: 'in_progress', summary: [], type: 'reasoning' },
      output_index: 0,
    });
    expect(
      events.filter((event) => event.item_id === reasoningId).map((event) => event.type),
    ).toEqual([
      'response.reasoning_summary_part.added',
      'response.reasoning_summary_text.delta',
      'response.reasoning_summary_text.delta',
      'response.reasoning_summary_text.done',
      'response.reasoning_summary_part.done',
    ]);
    expect(reasoningDoneIndex).toBeGreaterThan(reasoningAddedIndex);
    expect(messageAddedIndex).toBeGreaterThan(reasoningDoneIndex);
    expect(events[messageAddedIndex]).toMatchObject({ output_index: 1 });
    expect(
      events.some(
        (event) => event.item_id === reasoningId && event.type === 'response.output_text.delta',
      ),
    ).toBe(false);
    expect(terminal.response.output).toEqual([
      expect.objectContaining({
        id: reasoningId,
        status: 'completed',
        summary: [{ text: 'Inspecting the route.', type: 'summary_text' }],
        type: 'reasoning',
      }),
      expect.objectContaining({
        content: [{ annotations: [], text: 'Done.', type: 'output_text' }],
        phase: 'final_answer',
        type: 'message',
      }),
    ]);
    expect(OpenAIResponsesSessionStore.get(terminal.response.id)?.response).toMatchObject({
      output: terminal.response.output,
    });
  });

  it('closes native reasoning before a Responses tool item through the streaming path', async () => {
    const upstream = createUpstream({
      streamFrames: [
        geminiStreamFrame({
          candidates: [
            {
              content: { parts: [{ text: 'Looking up docs.', thought: true }], role: 'model' },
            },
          ],
        }),
        geminiStreamFrame({
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: {
                      args: { query: 'Responses API' },
                      id: 'call_reasoning_tool',
                      name: 'lookup',
                    },
                  },
                ],
                role: 'model',
              },
              finishReason: 'STOP',
            },
          ],
          modelVersion: 'gemini-3-flash',
        }),
      ],
    });
    const lease = createLease([createAccount('acc-1')]);
    const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
    const reply = createReply();

    await controller.responses(
      {
        input: 'Use the available tool.',
        model: 'gemini-3-flash',
        store: false,
        stream: true,
        tools: [{ function: { name: 'lookup', parameters: { type: 'object' } }, type: 'function' }],
      },
      reply as never,
    );

    if (!(reply.body instanceof Observable)) {
      throw new Error('Expected a Responses stream');
    }
    const events = parseResponsesStreamEvents(await collect(reply.body));
    const reasoningDoneIndex = events.findIndex(
      (event) =>
        event.type === 'response.output_item.done' &&
        typeof event.item === 'object' &&
        event.item !== null &&
        !Array.isArray(event.item) &&
        Reflect.get(event.item, 'type') === 'reasoning',
    );
    const toolAddedIndex = events.findIndex(
      (event) =>
        event.type === 'response.output_item.added' &&
        typeof event.item === 'object' &&
        event.item !== null &&
        !Array.isArray(event.item) &&
        Reflect.get(event.item, 'type') === 'function_call',
    );
    const terminal = z
      .object({
        response: z.object({
          output: z.array(z.object({ type: z.string() }).passthrough()),
          status: z.literal('completed'),
        }),
        type: z.literal('response.completed'),
      })
      .parse(events.at(-1));

    expect(events.map((event) => event.sequence_number)).toEqual(
      events.map((_event, index) => index),
    );
    expect(reasoningDoneIndex).toBeGreaterThanOrEqual(0);
    expect(toolAddedIndex).toBeGreaterThan(reasoningDoneIndex);
    expect(events[reasoningDoneIndex]).toMatchObject({ output_index: 0 });
    expect(events[toolAddedIndex]).toMatchObject({
      item: expect.objectContaining({ call_id: 'call_reasoning_tool', type: 'function_call' }),
      output_index: 1,
    });
    expect(terminal.response.output).toEqual([
      expect.objectContaining({ type: 'reasoning' }),
      expect.objectContaining({ call_id: 'call_reasoning_tool', type: 'function_call' }),
    ]);
  });

  it.each([false, true])(
    'sends only image data upstream with an empty text block present=%s',
    async (includeEmptyText) => {
      const upstream = createUpstream({ generate: geminiTextResponse('ok') });
      const lease = createLease([createAccount('acc-1')]);
      const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
      const reply = createReply();
      const image = {
        type: 'input_image',
        image_url: `data:image/png;base64,${PIXEL_PNG.toString('base64')}`,
      };

      await controller.responses(
        {
          model: 'gemini-3-flash',
          input: [{ role: 'user', content: includeEmptyText ? [{ text: '' }, image] : [image] }],
          stream: false,
          store: false,
        },
        reply as never,
      );

      expect(reply.statusCode).toBe(200);
      expect(upstream.calls).toHaveLength(1);
      expect(upstream.calls[0]?.body.request.contents).toEqual([
        {
          role: 'user',
          parts: [{ inlineData: { mimeType: 'image/png', data: PIXEL_PNG.toString('base64') } }],
        },
      ]);
    },
  );

  it.each([
    {
      label: 'empty-type item',
      item: {
        type: '',
        role: 'user',
        content: [{ type: 'input_image', file_id: 'file_missing' }],
      },
      param: 'body.input.0.content.0',
    },
    {
      label: 'object content',
      item: {
        type: 'message',
        role: 'user',
        content: { type: 'input_image', file_id: 'file_missing' },
      },
      param: 'body.input.0.content',
    },
  ])('preserves attachment preflight errors in $label', async ({ item, param }) => {
    const upstream = createUpstream({});
    const lease = createLease([createAccount('acc-1')]);
    const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
    const reply = createReply();
    const input = [item, { role: 'user', content: 'Keep this text.' }];
    const before = structuredClone(input);

    await controller.responses({ model: 'gemini-3-flash', input }, reply as never);

    expect(reply.statusCode).toBe(404);
    expect(reply.body).toEqual({
      error: {
        code: 'file_not_found',
        message: `${param} references 'file_missing', but the file store is not available on this proxy`,
        param,
        type: 'invalid_request_error',
      },
    });
    expect(lease.getNextToken).not.toHaveBeenCalled();
    expect(upstream.calls).toEqual([]);
    expect(input).toEqual(before);
  });

  it.each([false, true])('excludes ignored input from upstream with stream=%s', async (stream) => {
    const upstream = createUpstream({
      generate: geminiTextResponse('ok'),
      streamFrames: [geminiStreamFrame(geminiTextResponse('ok'))],
    });
    const lease = createLease([createAccount('acc-1')]);
    const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
    const reply = createReply();
    const input = [
      { type: '', role: 'user', content: 'Ignored empty-type text.' },
      { type: 'message', role: 'user', content: { legacy: 'Ignored object text.' } },
      { role: 'user', content: 'Keep only this.' },
    ];
    const before = structuredClone(input);

    await controller.responses(
      { model: 'gemini-3-flash', input, stream, store: false },
      reply as never,
    );
    if (stream) {
      if (!(reply.body instanceof Observable)) {
        throw new Error('Expected a Responses stream');
      }
      expect(await collect(reply.body)).toContain('"type":"response.completed"');
    } else {
      expect(reply.statusCode).toBe(200);
    }

    expect(upstream.calls).toHaveLength(1);
    expect(upstream.calls[0]?.body.request.contents).toEqual([
      { role: 'user', parts: [{ text: 'Keep only this.' }] },
    ]);
    expect(input).toEqual(before);
  });

  it.each([false, true])(
    'preserves tool-result text and image through the real Responses path with stream=%s',
    async (stream) => {
      const upstream = createUpstream({
        generate: geminiTextResponse('ok'),
        streamFrames: [geminiStreamFrame(geminiTextResponse('ok'))],
      });
      const lease = createLease([createAccount('acc-1')]);
      const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
      const reply = createReply();

      await controller.responses(
        {
          model: 'gemini-3-flash',
          stream,
          store: false,
          input: [
            { role: 'user', content: 'Generate an image.' },
            {
              type: 'function_call',
              call_id: 'call_image',
              name: 'view_image',
              arguments: '{}',
            },
            {
              type: 'function_call_output',
              call_id: 'call_image',
              output: [
                { type: 'input_text', text: 'image generated' },
                {
                  type: 'input_image',
                  image_url: `data:image/gif;name=source;BASE64,${PIXEL_GIF.toString('base64')}`,
                },
              ],
            },
          ],
        },
        reply as never,
      );
      if (stream) {
        if (!(reply.body instanceof Observable)) {
          throw new Error('Expected a Responses stream');
        }
        await collect(reply.body);
      }

      const result = upstream.calls[0]?.body.request.contents.slice(2);
      expect(result).toEqual([
        {
          role: 'model',
          parts: [
            {
              functionResponse: {
                name: 'view_image',
                response: { output: 'image generated' },
                id: 'call_image',
              },
            },
          ],
        },
        {
          role: 'user',
          parts: [{ inlineData: { mimeType: 'image/gif', data: PIXEL_GIF.toString('base64') } }],
        },
      ]);
      expect(JSON.stringify(result)).not.toContain('data:image/');
    },
  );

  it('maps Responses message audio_url to provider-readable media', async () => {
    const upstream = createUpstream({ generate: geminiTextResponse('ok') });
    const lease = createLease([createAccount('acc-1')]);
    const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
    const reply = createReply();

    await controller.responses(
      {
        model: 'gemini-3-flash',
        stream: false,
        store: false,
        input: [
          {
            type: 'message',
            role: 'user',
            content: [
              {
                type: 'audio_url',
                audio_url: { url: 'https://example.com/sample.wav', mimeType: 'audio/wav' },
              },
            ],
          },
        ],
      },
      reply as never,
    );

    expect(reply.statusCode).toBe(200);
    expect(upstream.calls[0]?.body.request.contents).toEqual([
      {
        role: 'user',
        parts: [
          {
            fileData: { fileUri: 'https://example.com/sample.wav', mimeType: 'audio/wav' },
          },
        ],
      },
    ]);
  });

  it('uses the Responses tool audio_url fallback for an unreadable source', async () => {
    const upstream = createUpstream({ generate: geminiTextResponse('ok') });
    const lease = createLease([createAccount('acc-1')]);
    const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
    const reply = createReply();

    await controller.responses(
      {
        model: 'gemini-3-flash',
        stream: false,
        store: false,
        input: [
          { role: 'user', content: 'Inspect the audio.' },
          {
            type: 'function_call',
            call_id: 'call_audio',
            name: 'inspect_audio',
            arguments: '{}',
          },
          {
            type: 'function_call_output',
            call_id: 'call_audio',
            output: [{ type: 'audio_url', audio_url: { url: 'unresolvable-audio' } }],
          },
        ],
      },
      reply as never,
    );

    expect(upstream.calls[0]?.body.request.contents[2]?.parts).toEqual([
      expect.objectContaining({
        functionResponse: {
          name: 'inspect_audio',
          response: { output: '[audio]' },
          id: 'call_audio',
        },
      }),
    ]);
  });

  it.each([false, true])(
    'restores a stored parent for store:false without retaining the transient response, stream=%s',
    async (stream) => {
      let generateCount = 0;
      const upstream = createUpstream({
        generate: () => geminiTextResponse(generateCount++ === 0 ? 'root answer' : 'next answer'),
        streamFrames: [geminiStreamFrame(geminiTextResponse('next answer'))],
      });
      const lease = createLease([createAccount('acc-1')]);
      const controller = new OpenAIOperations(createGateway(upstream, lease).openAIService);
      const rootReply = createReply();

      await controller.responses(
        {
          model: 'gemini-3-flash',
          input: 'root request',
          instructions: 'Stay concise.',
          tools: [
            {
              type: 'function',
              function: { name: 'lookup', parameters: { type: 'object' } },
            },
          ],
        },
        rootReply as never,
      );
      const rootResponseId = z.object({ id: z.string().min(1) }).parse(rootReply.body).id;
      const replayWithoutIds = (
        OpenAIResponsesSessionStore.get(rootResponseId)?.inputItems ?? []
      ).map((item) => {
        const copy = structuredClone(item);
        if (typeof copy === 'object' && copy !== null && !Array.isArray(copy)) {
          Reflect.deleteProperty(copy, 'id');
        }
        return copy;
      });
      const transientReply = createReply();
      await controller.responses(
        {
          input: [...replayWithoutIds, { type: 'message', role: 'user', content: 'next request' }],
          previous_response_id: rootResponseId,
          store: false,
          stream,
        },
        transientReply as never,
      );

      let transientResponseId: string;
      if (stream) {
        if (!(transientReply.body instanceof Observable)) {
          throw new Error('Expected a Responses stream');
        }
        const events = (await collect(transientReply.body))
          .split('\n')
          .filter((line) => line.startsWith('data: {'))
          .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
        const completed = events.find((event) => event.type === 'response.completed');
        transientResponseId = z
          .object({ response: z.object({ id: z.string().min(1) }) })
          .parse(completed).response.id;
      } else {
        transientResponseId = z.object({ id: z.string().min(1) }).parse(transientReply.body).id;
      }

      expect(upstream.calls[1]?.body.request.contents).toEqual([
        { role: 'user', parts: [{ text: 'root request' }] },
        { role: 'model', parts: [{ text: 'root answer' }] },
        { role: 'user', parts: [{ text: 'next request' }] },
      ]);
      expect(upstream.calls[1]?.body.request.systemInstruction).toMatchObject({
        role: 'user',
        parts: [{ text: expect.stringContaining('Stay concise.') }],
      });
      expect(JSON.stringify(upstream.calls[1]?.body.request.tools)).toContain('lookup');
      expect(OpenAIResponsesSessionStore.get(transientResponseId)).toBeNull();
      const initialSessionKey = z
        .object({ sessionKey: z.string().min(1) })
        .parse(lease.getNextToken.mock.calls[0]?.[0]).sessionKey;
      expect(lease.getNextToken).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ sessionKey: initialSessionKey }),
      );
    },
  );
});
