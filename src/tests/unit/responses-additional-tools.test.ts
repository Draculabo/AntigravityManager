import { describe, expect, it } from 'vitest';
import { OpenAIOperations } from '@/server/gateway/modules/openai/openai-operations.service';
import { OpenAIResponsesSessionStoreImpl } from '@/server/gateway/modules/openai/responses/openai-responses-session.store';
import { createResponsesWebSocketOperations } from '@/server/gateway/modules/openai/responses/openai-responses-websocket.operations';
import { OpenAIResponsesWebSocketProtocol } from '@/server/gateway/modules/openai/responses/openai-responses-websocket.protocol';
import {
  createAccount,
  createGateway,
  createLease,
  createUpstream,
} from './proxy-real-path.harness';

const model = 'gemini-3-flash';
const message = { type: 'message', role: 'user', content: 'Read my project' };
const read = { type: 'function', name: 'read', parameters: { type: 'object' } };
const updated = { ...read, description: 'Read a file' };
const write = { type: 'function', name: 'write', parameters: { type: 'object' } };
const repo = { type: 'namespace', name: 'repo', tools: [read] };
const more = { type: 'additional_tools', tools: [{ ...repo, tools: [updated, write] }] };
const expected = [{ ...repo, tools: [updated, write] }, read];

function fixture() {
  const store = new OpenAIResponsesSessionStoreImpl();
  const { openAIService } = createGateway(
    createUpstream({}),
    createLease([createAccount('acc-1')]),
  );
  const operations = new OpenAIOperations(openAIService, undefined, undefined, store);
  const socket = createResponsesWebSocketOperations(operations, openAIService);
  return {
    store,
    operations,
    protocol: new OpenAIResponsesWebSocketProtocol(socket.validateRequest),
  };
}

describe('Responses dynamic tool declarations', () => {
  it('preserves custom formats and replaces a named tool only in its own scope', async () => {
    const { operations, store } = fixture();
    try {
      const custom = { type: 'custom', custom: { name: 'patch', format: { type: 'text' } } };
      const next = await operations.prepareResponsesRequest({
        model,
        tools: [repo, read, { type: 'web_search' }],
        input: [
          { type: 'additional_tools', tools: [custom, updated] },
          { type: 'additional_tools', tools: [{ type: 'web_search', search_context_size: 'low' }] },
          message,
        ],
      });
      expect(next?.request.tools).toEqual([
        repo,
        updated,
        { type: 'web_search', search_context_size: 'low' },
        custom,
      ]);
      expect(next?.session.inputItems).toEqual([message]);
    } finally {
      store.clear();
    }
  });

  it('merges into inherited namespaces without modifying the parent or saving declarations as conversation', async () => {
    const { operations, store } = fixture();
    try {
      const first = await operations.prepareResponsesRequest({
        model,
        tools: [repo, read],
        input: [message],
      });
      if (!first) {
        throw new Error('Missing parent response');
      }
      const reply = { type: 'message', role: 'assistant', content: 'Project read' };
      store.saveDelta(first.responseId, {
        ...first.session,
        inputDelta: first.session.inputItems,
        responseOutput: [reply],
        parent: first.parent,
        routingSessionId: first.routingSessionId,
      });
      const next = await operations.prepareResponsesRequest({
        previous_response_id: first.responseId,
        input: [more, { ...message, content: 'Write my file' }],
      });
      expect(next?.request.tools).toEqual(expected);
      expect(next?.session.tools).toEqual(expected);
      expect(next?.resolvedInput).toEqual([
        message,
        reply,
        { ...message, content: 'Write my file' },
      ]);
      expect(next?.session.inputItems).toEqual([{ ...message, content: 'Write my file' }]);
      expect(store.get(first.responseId)?.tools).toEqual([repo, read]);
    } finally {
      store.clear();
    }
  });

  it('rejects malformed declarations without publishing them and honors a later explicit reset', async () => {
    const { protocol, store } = fixture();
    try {
      await protocol.accept({
        type: 'response.create',
        model,
        tools: [repo, read],
        input: [message],
      });
      await expect(
        protocol.accept({
          type: 'response.append',
          input: [{ type: 'additional_tools', tools: [null] }],
        }),
      ).rejects.toThrow();
      const append = { type: 'response.append', input: [more, message] };
      await expect(protocol.accept(append)).resolves.toMatchObject({
        request: { tools: expected, input: [message, message] },
      });
      await expect(
        protocol.accept({ type: 'response.append', input: [message] }),
      ).resolves.toMatchObject({ request: { tools: expected } });
      await expect(
        protocol.accept({ type: 'response.append', input: [message], tools: [] }),
      ).resolves.toMatchObject({ request: { tools: [] } });
    } finally {
      protocol.dispose();
      store.clear();
    }
  });
});
