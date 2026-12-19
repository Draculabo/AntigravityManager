import { PassThrough, Readable } from 'node:stream';

import { Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  collect,
  createAccount,
  createGateway,
  createLease,
  createUpstream,
} from './proxy-real-path.harness';

type Protocol = 'chat' | 'responses' | 'anthropic' | 'gemini';

function mapStream(protocol: Protocol, source: Readable): Observable<string> {
  const gateway = createGateway(createUpstream({}), createLease([createAccount('stream-fixture')]));
  const [service, method] = (
    {
      chat: [gateway.openAIService, 'processStreamResponse'],
      responses: [gateway.openAIService, 'processResponsesStreamResponse'],
      anthropic: [gateway.anthropicService, 'processAnthropicInternalStream'],
      gemini: [gateway.geminiService, 'passthroughSseStream'],
    } as const
  )[protocol];
  const processStream: unknown = Reflect.get(service, method);
  if (typeof processStream !== 'function') {
    throw new Error('Stream processor is unavailable');
  }
  const result: unknown = Reflect.apply(processStream, service, [source, 'gemini-3-pro']);
  if (!(result instanceof Observable)) {
    throw new Error('Stream processor did not return an Observable');
  }
  return result;
}

function dataEvents(wire: string): Array<Record<string, unknown>> {
  return wire
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
}

const protocols: Protocol[] = ['chat', 'responses', 'anthropic', 'gemini'];

function frame(response: object): string {
  return `data: ${JSON.stringify({ response })}`;
}

describe('stream terminal compatibility', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(protocols)(
    'retains a complete final text event without a newline on %s',
    async (protocol) => {
      const source = Readable.from([
        Buffer.from(
          frame({
            candidates: [{ content: { parts: [{ text: 'tail answer' }] }, finishReason: 'STOP' }],
          }),
        ),
      ]);
      const wire = await collect(mapStream(protocol, source));
      expect(wire).toContain('tail answer');
      expect(wire).not.toContain('error');
      expect(wire).not.toContain('failed');
    },
  );

  it.each(protocols)(
    'retains a complete final tool call without a newline on %s',
    async (protocol) => {
      const source = Readable.from([
        Buffer.from(
          frame({
            candidates: [
              {
                content: { parts: [{ functionCall: { name: 'lookup', args: { key: 'value' } } }] },
                finishReason: 'STOP',
              },
            ],
          }),
        ),
      ]);
      const wire = await collect(mapStream(protocol, source));
      expect(wire).toContain('lookup');
      expect(wire).toContain('value');
      expect(wire).not.toContain('error');
      expect(wire).not.toContain('failed');
    },
  );

  it.each(protocols)('reports truncated JSON at EOF on %s', async (protocol) => {
    const wire = await collect(
      mapStream(protocol, Readable.from([Buffer.from('data: {"response":')])),
    );
    const events = dataEvents(wire);
    expect(
      events.some(
        (event) => 'error' in event || event.type === 'error' || event.type === 'response.failed',
      ),
    ).toBe(true);
    expect(wire).not.toContain('[DONE]');
    expect(wire).not.toContain('message_stop');
    expect(wire).not.toContain('response.completed');
  });

  it.each(protocols)('preserves MAX_TOKENS after thinking on %s', async (protocol) => {
    const wire = await collect(
      mapStream(
        protocol,
        Readable.from([
          Buffer.from(
            frame({
              candidates: [
                {
                  content: { parts: [{ text: 'reasoning', thought: true }] },
                  finishReason: 'MAX_TOKENS',
                },
              ],
              usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 6, totalTokenCount: 10 },
            }),
          ),
        ]),
      ),
    );
    const expected = {
      chat: '"finish_reason":"length"',
      responses: 'max_output_tokens',
      anthropic: '"stop_reason":"max_tokens"',
      gemini: '"finishReason":"MAX_TOKENS"',
    }[protocol];
    expect(wire).toContain(expected);
    expect(wire).not.toContain('response.failed');
    expect(wire).not.toContain('event: error');
    expect(wire).not.toContain('"error":');
  });

  it.each(protocols)('reports EOF without output or a finish reason on %s', async (protocol) => {
    const wire = await collect(
      mapStream(
        protocol,
        Readable.from([
          Buffer.from(
            `${frame({ candidates: [{ content: { parts: [{ text: 'reasoning', thought: true }] } }] })}\n\n`,
          ),
        ]),
      ),
    );
    const events = dataEvents(wire);
    expect(
      events.some(
        (event) => 'error' in event || event.type === 'error' || event.type === 'response.failed',
      ),
    ).toBe(true);
    expect(wire).not.toContain('[DONE]');
    expect(wire).not.toContain('message_stop');
    expect(wire).not.toContain('response.completed');
  });

  it('forwards a native Gemini thought-only STOP with usage intact', async () => {
    const response = {
      candidates: [
        { content: { parts: [{ thought: true, text: 'reasoning' }] }, finishReason: 'STOP' },
      ],
      usageMetadata: { promptTokenCount: 4, thoughtsTokenCount: 6, totalTokenCount: 10 },
    };
    const wire = await collect(
      mapStream('gemini', Readable.from([Buffer.from(frame(response) + '\n\n')])),
    );
    expect(dataEvents(wire)).toEqual([response]);
  });

  it('emits no injected heartbeat during an idle Gemini stream', () => {
    vi.useFakeTimers();
    const source = new PassThrough();
    const chunks: string[] = [];
    const subscription = mapStream('gemini', source).subscribe((chunk) => chunks.push(chunk));
    vi.advanceTimersByTime(15_000);
    expect(chunks).toEqual([]);
    subscription.unsubscribe();
    source.destroy();
  });
});
