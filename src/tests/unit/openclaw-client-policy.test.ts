import { expect, it } from 'vitest';
import { clientConfigDocument } from '@/modules/proxy-gateway/agent-tools/client-config-document';
import { planClientConfig } from '@/modules/proxy-gateway/agent-tools/client-config-plan';

it.each([
  { allow: undefined, after: ['antigravity-manager/*'] },
  { allow: [], after: ['antigravity-manager/*'] },
  { allow: ['personal/model'], after: ['personal/model', 'antigravity-manager/*'] },
])('adds the Manager model pattern to the OpenClaw allow list ($allow)', ({ allow, after }) => {
  const document = clientConfigDocument(
    'openclaw',
    JSON.stringify({
      models: { mode: 'replace' },
      agents: { defaults: { modelPolicy: { allow }, model: { primary: 'personal/model' } } },
    }),
  );
  const planned = planClientConfig(
    {
      client: 'openclaw',
      action: 'sync',
      version: 'v2',
      modelsMode: 'preserve',
      baseUrl: 'http://localhost:8045/agent/openclaw/v1',
      models: ['gemini-3-flash', 'unlisted-model'],
      activateModel: 'gemini-3-flash',
    },
    document,
    {
      client: 'openclaw',
      version: 1,
      fields: [],
      allowAdded: false,
      allowWasAbsent: false,
      createdMaps: [],
    },
    'openclaw.json',
    'a'.repeat(64),
    'fixture-key',
  );
  expect(document.get(['agents', 'defaults', 'modelPolicy', 'allow'])).toEqual(after);
  expect(document.get(['models', 'mode'])).toBe('merge');
  expect(planned.preview.modelsMode).toBe('merge');
  expect(planned.preview.modelsModeChanged).toBe(true);
  expect(document.get(['models', 'providers', 'antigravity-manager', 'baseUrl'])).toBe(
    'http://localhost:8045/agent/openclaw/v1',
  );
  expect(document.get(['models', 'providers', 'antigravity-manager', 'models'])).toMatchObject([
    {
      id: 'gemini-3-flash',
      contextWindow: 1024000,
      maxTokens: 65536,
      reasoning: true,
      input: ['text', 'image'],
    },
    {
      id: 'unlisted-model',
      contextWindow: 128000,
      maxTokens: 16384,
      reasoning: false,
      input: ['text', 'image'],
    },
  ]);
  expect(document.get(['agents', 'defaults', 'model', 'primary'])).toBe(
    'antigravity-manager/gemini-3-flash',
  );

  planClientConfig(
    { client: 'openclaw', action: 'remove' },
    document,
    planned.receipt,
    'openclaw.json',
    'b'.repeat(64),
    'fixture-key',
  );
  expect(document.get(['agents', 'defaults', 'modelPolicy', 'allow'])).toEqual(allow);
  expect(document.get(['models', 'mode'])).toBe('replace');
});
