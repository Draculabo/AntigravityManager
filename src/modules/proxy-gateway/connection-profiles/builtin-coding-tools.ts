export const codingToolProtocols = [
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
  'gemini-native',
] as const;

export const codingToolSdks = [
  '@ai-sdk/anthropic',
  '@ai-sdk/openai',
  '@ai-sdk/openai-compatible',
] as const;

interface CodingToolConnection {
  protocol: (typeof codingToolProtocols)[number];
  sdk: (typeof codingToolSdks)[number] | null;
}

interface BuiltinCodingToolDescriptor<Id extends string = string> {
  id: Id;
  name: string;
  connections: readonly [CodingToolConnection, ...CodingToolConnection[]];
  requiresActiveModel?: true;
  manualModelSelection?: true;
  defaultVersion?: 'v1' | 'v2';
  discoversModels?: true;
  defaultDshProfile?: string;
  scopedChat?: true;
}

const openaiChat = { protocol: 'openai-completions', sdk: null } as const;

export const builtinCodingTools = [
  {
    id: 'claude',
    name: 'Claude Code',
    connections: [{ protocol: 'anthropic-messages', sdk: null }],
    requiresActiveModel: true,
  },
  {
    id: 'codex',
    name: 'Codex',
    connections: [{ protocol: 'openai-responses', sdk: null }],
    requiresActiveModel: true,
  },
  {
    id: 'grok-build',
    name: 'Grok Build',
    connections: [{ protocol: 'openai-responses', sdk: null }],
    requiresActiveModel: true,
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    connections: [
      { protocol: 'openai-completions', sdk: '@ai-sdk/openai-compatible' },
      { protocol: 'anthropic-messages', sdk: '@ai-sdk/anthropic' },
      { protocol: 'openai-responses', sdk: '@ai-sdk/openai' },
    ],
  },
  {
    id: 'hermes',
    name: 'Hermes',
    connections: [openaiChat],
    scopedChat: true,
    discoversModels: true,
  },
  {
    id: 'openclaw',
    name: 'OpenClaw',
    connections: [openaiChat],
    scopedChat: true,
    defaultVersion: 'v2',
  },
  {
    id: 'dsh',
    name: 'DSH',
    connections: [
      openaiChat,
      { protocol: 'anthropic-messages', sdk: null },
      { protocol: 'openai-responses', sdk: null },
    ],
    scopedChat: true,
    defaultDshProfile: 'web',
  },
  { id: 'kimi-code', name: 'Kimi Code', connections: [openaiChat], scopedChat: true },
  { id: 'qwen-code', name: 'Qwen Code', connections: [openaiChat], scopedChat: true },
  { id: 'droid', name: 'Factory Droid', connections: [openaiChat], manualModelSelection: true },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    connections: [{ protocol: 'gemini-native', sdk: null }],
  },
  {
    id: 'antigravity-cli',
    name: 'Antigravity CLI',
    connections: [{ protocol: 'gemini-native', sdk: null }],
    requiresActiveModel: true,
  },
  { id: 'pi', name: 'Pi', connections: [openaiChat], scopedChat: true },
] as const satisfies readonly BuiltinCodingToolDescriptor[];

export type BuiltinCodingToolId = (typeof builtinCodingTools)[number]['id'];
export const builtinCodingToolIds = builtinCodingTools.map(({ id }) => id);
export const scopedChatTools = builtinCodingTools.filter((tool) => 'scopedChat' in tool);
export const scopedChatToolIds = scopedChatTools.map(({ id }) => id);

type RegisteredCodingTool = BuiltinCodingToolDescriptor<BuiltinCodingToolId>;

const toolsById = new Map<string, RegisteredCodingTool>(
  builtinCodingTools.map((tool) => [tool.id, tool]),
);

export function getBuiltinCodingTool(id: BuiltinCodingToolId): RegisteredCodingTool {
  const tool = toolsById.get(id);
  if (!tool) {
    throw new Error(`Unknown built-in coding tool: ${id}`);
  }
  return tool;
}

export function codingToolChatScope(id: (typeof scopedChatToolIds)[number]): string {
  return `/agent/${id}`;
}

export function codingToolGatewayUrl(id: BuiltinCodingToolId, baseUrl: string): string {
  const scoped = scopedChatTools.find((tool) => tool.id === id);
  if (!scoped) {
    return baseUrl;
  }
  const url = new URL(baseUrl);
  if (url.hostname === 'localhost' && url.pathname === '/' && !url.search && !url.hash) {
    url.pathname = `${codingToolChatScope(scoped.id)}/v1`;
    return url.toString();
  }
  return baseUrl;
}
