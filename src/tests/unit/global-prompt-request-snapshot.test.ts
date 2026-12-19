import { Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { getServerConfig, setServerConfig } from '@/server/server-config';
import {
  collect,
  createAccount,
  createGateway,
  createLease,
  createUpstream,
  geminiTextResponse,
} from './proxy-real-path.harness';

vi.mock('@/server/gateway/common/utils/request-user-agent', () => ({
  resolveRequestUserAgent: async () => 'controlled-prompt-snapshot/0.0.0',
  buildContentRequestUserAgent: () => 'controlled-prompt-snapshot/0.0.0',
  resolveLocalInstalledVersion: () => '0.0.0',
}));
const previous = getServerConfig() ?? DEFAULT_APP_CONFIG.proxy;
afterEach(() => {
  setServerConfig(previous);
  vi.restoreAllMocks();
});
function configure(content: string | null) {
  setServerConfig({
    ...DEFAULT_APP_CONFIG.proxy,
    global_system_prompt: { enabled: content !== null, content: content ?? '' },
  });
}

describe.each(['chat', 'responses', 'messages', 'gemini'] as const)(
  '%s global prompt snapshot',
  (protocol) => {
    it('preserves the serialized prefix as two more turns arrive', async () => {
      configure('  fixed instruction  ');
      const upstream = createUpstream({ generate: geminiTextResponse('answer') });
      const gateway = createGateway(upstream, createLease([createAccount('prefix')]));
      const history = [
        { role: 'user', content: 'initial request' },
        { role: 'assistant', content: 'answer' },
        { role: 'user', content: 'next request' },
        { role: 'assistant', content: 'another answer' },
        { role: 'user', content: 'last request' },
      ];
      for (const end of [1, 3, 5]) {
        const messages = history.slice(0, end);
        if (protocol === 'gemini') {
          await gateway.geminiService.handleGeminiGenerateContent('gemini-3-flash', {
            contents: messages.map(({ role, content }) => ({
              role: role === 'assistant' ? 'model' : 'user',
              parts: [{ text: content }],
            })),
          });
        } else if (protocol === 'messages') {
          await gateway.anthropicService.handleAnthropicMessages({
            model: 'claude-sonnet-4-6-thinking',
            max_tokens: 32,
            messages,
          });
        } else {
          await gateway.openAIService.handleChatCompletions(
            { model: 'gemini-3-flash', messages },
            protocol === 'responses' ? 'responses' : 'chat-completions',
          );
        }
      }
      expect(upstream.calls).toHaveLength(3);
      for (const [index, call] of upstream.calls.entries()) {
        const { systemInstruction, contents } = call.body.request;
        expect(systemInstruction).toEqual(upstream.calls[0].body.request.systemInstruction);
        expect(systemInstruction?.parts[0].text).toContain('  fixed instruction  ');
        expect(JSON.stringify(contents)).toBe(
          JSON.stringify(upstream.calls[2].body.request.contents.slice(0, index * 2 + 1)),
        );
        expect(contents[0].parts[0].text).toBe('initial request');
      }
    });

    it.each([
      { stream: false, initial: '  initial fixture policy  ' },
      { stream: true, initial: '  initial fixture policy  ' },
      { stream: false, initial: null },
      { stream: true, initial: null },
    ])(
      'pins configuration before leasing and observes the next request, %j',
      async ({ stream, initial }) => {
        const account = createAccount('controlled-snapshot');
        const lease = createLease([account]);
        lease.getNextToken.mockImplementationOnce(async () => {
          configure('new fixture policy');
          return account;
        });
        const upstream = createUpstream({
          generate: geminiTextResponse('answer'),
          streamFrames: [{ response: geminiTextResponse('answer') }],
        });
        const gateway = createGateway(upstream, lease);
        const execute = async () => {
          const result =
            protocol === 'gemini'
              ? stream
                ? await gateway.geminiService.handleGeminiStreamGenerateContent('gemini-3-flash', {
                    contents: [{ role: 'user', parts: [{ text: 'fixture request' }] }],
                  })
                : await gateway.geminiService.handleGeminiGenerateContent('gemini-3-flash', {
                    contents: [{ role: 'user', parts: [{ text: 'fixture request' }] }],
                  })
              : protocol === 'messages'
                ? await gateway.anthropicService.handleAnthropicMessages({
                    model: 'claude-sonnet-4-6-thinking',
                    max_tokens: 32,
                    stream,
                    messages: [{ role: 'user', content: 'fixture request' }],
                  })
                : await gateway.openAIService.handleChatCompletions(
                    {
                      model: 'gemini-3-flash',
                      stream,
                      messages: [{ role: 'user', content: 'fixture request' }],
                    },
                    protocol === 'responses' ? 'responses' : 'chat-completions',
                  );
          if (result instanceof Observable) {
            await collect(result);
          }
        };
        configure(initial);
        await execute();
        await execute();
        expect(upstream.calls).toHaveLength(2);
        expect(
          upstream.calls.map((call) => call.body.request.systemInstruction?.parts[0].text),
        ).toEqual([
          initial === null
            ? undefined
            : '<global_system_prompt>\n  initial fixture policy  \n</global_system_prompt>',
          '<global_system_prompt>\nnew fixture policy\n</global_system_prompt>',
        ]);
      },
    );
  },
);
