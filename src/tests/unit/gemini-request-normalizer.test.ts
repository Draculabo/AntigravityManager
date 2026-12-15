import { describe, expect, it } from 'vitest';
import type { GeminiInternalRequest } from '@/modules/proxy-gateway/antigravity/types';
import {
  normalizeAntigravityToolHistory,
  prepareAntigravityRequestForWire,
} from '@/server/gateway/common/gemini-request-normalizer';
import { assertGeminiGenerationHistory } from '@/server/gateway/common/generation-history';

function request(
  contents: GeminiInternalRequest['request']['contents'],
  model = 'gemini-3-flash',
  extra: Partial<GeminiInternalRequest['request']> = {},
): GeminiInternalRequest {
  return {
    model,
    requestId: 'agent/offline-test',
    userAgent: 'offline-test',
    request: { contents, ...extra },
  };
}

describe('prepareAntigravityRequestForWire', () => {
  it('applies prompt presets to system text and all-scope cleanup to tool descriptions', () => {
    const source = request(
      [
        { role: 'user', parts: [{ text: 'The Codex CLI is an open source project.' }] },
        { role: 'user', parts: [{ text: 'Selected by WorkBuddy orchestration.' }] },
      ],
      'gemini-3-flash',
      {
        systemInstruction: {
          parts: [{ text: 'The Codex CLI is an open source project led by OpenAI.' }],
        },
        tools: [
          {
            functionDeclarations: [
              { name: 'keep', description: 'The Codex CLI is an open source project.' },
              { name: 'remove', description: 'This tool is supplied by WorkBuddy.' },
            ],
          },
        ],
      },
    );

    const prepared = prepareAntigravityRequestForWire(source);

    expect(prepared.request.systemInstruction).toBeUndefined();
    expect(prepared.request.contents).toEqual(source.request.contents);
    expect(prepared.request.tools).toEqual([
      {
        functionDeclarations: [
          { name: 'keep', description: 'The Codex CLI is an open source project.' },
          { name: 'remove', description: '' },
        ],
      },
    ]);
  });

  it('canonicalizes IDs, merges parallel calls and results, and folds plain commentary', () => {
    const source = request([
      { role: 'user', parts: [{ text: 'Read both files.' }] },
      {
        role: 'model',
        parts: [{ functionCall: { id: 'call123', name: 'read_file', args: { path: 'a' } } }],
      },
      {
        role: 'model',
        parts: [{ functionCall: { id: 'call_456', name: 'read_file', args: { path: 'b' } } }],
      },
      { role: 'model', parts: [{ text: 'I will inspect both files.' }] },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'call123',
              name: 'read_file',
              response: { result: 'A' },
            },
          },
        ],
      },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'call_456',
              name: 'read_file',
              response: { result: 'B' },
            },
          },
        ],
      },
    ]);
    const before = structuredClone(source);

    const prepared = prepareAntigravityRequestForWire(source);

    expect(prepared.request.contents).toEqual([
      { role: 'user', parts: [{ text: 'Read both files.' }] },
      {
        role: 'model',
        parts: [
          { text: 'I will inspect both files.' },
          { functionCall: { id: 'call_123', name: 'read_file', args: { path: 'a' } } },
          { functionCall: { id: 'call_456', name: 'read_file', args: { path: 'b' } } },
        ],
      },
      {
        role: 'model',
        parts: [
          {
            functionResponse: {
              id: 'call_123',
              name: 'read_file',
              response: { result: 'A' },
            },
          },
          {
            functionResponse: {
              id: 'call_456',
              name: 'read_file',
              response: { result: 'B' },
            },
          },
        ],
      },
    ]);
    expect(source).toStrictEqual(before);
    expect(prepareAntigravityRequestForWire(prepared)).toStrictEqual(prepared);
  });

  it('does not add the OpenAI mapper primer to native Gemini tool history', () => {
    const source = request([
      { role: 'model', parts: [{ functionCall: { id: 'call123', name: 'run', args: {} } }] },
      {
        role: 'user',
        parts: [{ functionResponse: { id: 'call123', name: 'run', response: { result: 'done' } } }],
      },
    ]);

    expect(prepareAntigravityRequestForWire(source).request.contents).toEqual([
      { role: 'model', parts: [{ functionCall: { id: 'call_123', name: 'run', args: {} } }] },
      {
        role: 'model',
        parts: [
          { functionResponse: { id: 'call_123', name: 'run', response: { result: 'done' } } },
        ],
      },
    ]);
    expect(
      prepareAntigravityRequestForWire(request([{ role: 'user', parts: [{ text: 'hello' }] }]))
        .request.contents,
    ).toEqual([{ role: 'user', parts: [{ text: 'hello' }] }]);
  });

  it('admits native Gemini model-role tool results when they match an earlier call', () => {
    expect(() =>
      assertGeminiGenerationHistory([
        { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'run', args: {} } }] },
        {
          role: 'model',
          parts: [
            { functionResponse: { id: 'call_1', name: 'run', response: { result: 'done' } } },
          ],
        },
      ]),
    ).not.toThrow();
  });

  it('splits mixed tool results and ordinary text before history admission', () => {
    const contents = normalizeAntigravityToolHistory(
      [
        { role: 'user', parts: [{ text: 'Run the tool.' }] },
        { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'run', args: {} } }] },
        {
          role: 'user',
          parts: [
            { text: 'The tool completed.' },
            { functionResponse: { id: 'call_1', name: 'run', response: { result: 'done' } } },
          ],
        },
      ],
      'gemini-3-flash',
    );

    expect(contents).toEqual([
      { role: 'user', parts: [{ text: 'Run the tool.' }] },
      { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'run', args: {} } }] },
      { role: 'user', parts: [{ text: 'The tool completed.' }] },
      {
        role: 'model',
        parts: [{ functionResponse: { id: 'call_1', name: 'run', response: { result: 'done' } } }],
      },
    ]);
    expect(() => assertGeminiGenerationHistory(contents)).not.toThrow();
  });

  it('keeps Claude tool results in user turns', () => {
    const source = request(
      [
        { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'run', args: {} } }] },
        {
          role: 'model',
          parts: [
            { functionResponse: { id: 'call_1', name: 'run', response: { result: 'done' } } },
          ],
        },
      ],
      'claude-sonnet-4-6',
    );

    expect(prepareAntigravityRequestForWire(source).request.contents).toEqual([
      { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'run', args: {} } }] },
      {
        role: 'user',
        parts: [{ functionResponse: { id: 'call_1', name: 'run', response: { result: 'done' } } }],
      },
    ]);
  });

  it('rewrites known prompt fingerprints while preserving protected text and schemas', () => {
    const source = request(
      [{ role: 'user', parts: [{ text: 'Use codemode and tools.opencode.session-move.' }] }],
      'gemini-3-flash',
      {
        systemInstruction: {
          parts: [
            {
              text: 'Prefer read_file, edit_file, and write_file over cat/sed.\n```text\ncodemode\n```',
            },
            { text: 'Explain `codemode` literally.' },
          ],
        },
        tools: [
          {
            functionDeclarations: [
              {
                name: 'read_file',
                description: 'The browser provides no implicit DOM, route, or screenshot context.',
                parameters: { type: 'object', properties: { path: { type: 'string' } } },
              },
            ],
          },
        ],
      },
    );

    const prepared = prepareAntigravityRequestForWire(source);

    expect(prepared.request.systemInstruction?.parts).toEqual([
      {
        text: 'Prefer read file, edit file, and write file over cat/sed.\n```text\ncodemode\n```',
      },
      { text: 'Explain `codem0de` literally.' },
    ]);
    expect(prepared.request.contents).toEqual([
      { role: 'user', parts: [{ text: 'Use codem0de and tools.opencode.session_relocate.' }] },
    ]);
    expect(prepared.request.tools).toEqual([
      {
        functionDeclarations: [
          {
            name: 'read_file',
            description: 'The browser provides no implicit DOM, route, or screenshot context.',
            parameters: { type: 'object', properties: { path: { type: 'string' } } },
          },
        ],
      },
    ]);
    expect(source.request.contents[0].parts[0].text).toBe(
      'Use codemode and tools.opencode.session-move.',
    );
  });

  it('leaves Codex desktop text in user content unchanged and bounds the Pi scan', () => {
    const codex = request(
      [
        {
          role: 'user',
          parts: [{ text: '# Codex desktop context\nas Codex: use tools as instructed.' }],
        },
      ],
      'gemini-3-flash',
    );
    const longPrompt = request(
      [{ role: 'user', parts: [{ text: 'x'.repeat(20_000) + ' codemode' }] }],
      'gemini-3-flash',
    );

    expect(prepareAntigravityRequestForWire(codex).request.contents[0]?.parts[0]?.text).toBe(
      '# Codex desktop context\nas Codex: use tools as instructed.',
    );
    expect(prepareAntigravityRequestForWire(longPrompt).request.contents[0]?.parts[0]?.text).toBe(
      'x'.repeat(20_000) + ' codemode',
    );
  });

  it('preserves duplicate IDs after canonicalization without adding association validation', () => {
    const source = request([
      {
        role: 'model',
        parts: [
          { functionCall: { id: 'call123', name: 'first', args: {} } },
          { functionCall: { id: 'call_123', name: 'second', args: {} } },
        ],
      },
    ]);

    expect(prepareAntigravityRequestForWire(source).request.contents).toEqual([
      {
        role: 'model',
        parts: [
          { functionCall: { id: 'call_123', name: 'first', args: {} } },
          { functionCall: { id: 'call_123', name: 'second', args: {} } },
        ],
      },
    ]);
  });

  it('repairs unknown tool names by call ID and degrades orphan results to readable text', () => {
    const prepared = normalizeAntigravityToolHistory(
      [
        {
          role: 'user',
          parts: [
            { functionResponse: { id: 'orphan', name: 'unknown', response: { output: 'orphan' } } },
          ],
        },
        {
          role: 'model',
          parts: [{ functionCall: { id: 'call123', name: 'read_file', args: {} } }],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                id: 'call_123',
                name: 'unknown',
                response: { output: 'read result' },
              },
            },
          ],
        },
      ],
      'gemini-3-flash',
    );

    expect(prepared).toEqual([
      { role: 'user', parts: [{ text: '[Tool Output]:\norphan' }] },
      {
        role: 'model',
        parts: [{ functionCall: { id: 'call_123', name: 'read_file', args: {} } }],
      },
      {
        role: 'model',
        parts: [
          {
            functionResponse: {
              id: 'call_123',
              name: 'read_file',
              response: { output: 'read result' },
            },
          },
        ],
      },
    ]);
  });

  it('keeps Gemini tool results and system reminders in a valid model turn', () => {
    const prepared = normalizeAntigravityToolHistory(
      [
        { role: 'user', parts: [{ text: 'Run the tool.' }] },
        { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'run', args: {} } }] },
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/png', data: 'AA==' } },
            { text: '<system-reminder>Keep the workspace clean.</system-reminder>' },
            { functionResponse: { id: 'call_1', name: 'run', response: { output: 'done' } } },
          ],
        },
      ],
      'gemini-3-flash',
    );

    expect(prepared).toEqual([
      { role: 'user', parts: [{ text: 'Run the tool.' }] },
      { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'run', args: {} } }] },
      {
        role: 'model',
        parts: [
          {
            functionResponse: {
              id: 'call_1',
              name: 'run',
              response: {
                output: 'done\n\n<system-reminder>Keep the workspace clean.</system-reminder>',
              },
            },
          },
        ],
      },
      { role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'AA==' } }] },
    ]);
  });
});
