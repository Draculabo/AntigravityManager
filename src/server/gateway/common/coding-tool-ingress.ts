import type { IncomingMessage } from 'node:http';
import {
  codingToolChatScope,
  scopedChatTools,
} from '@/modules/proxy-gateway/connection-profiles/builtin-coding-tools';

const scopedChatPath =
  /^\/agent\/([a-z0-9-]{1,40})(\/(?:v1\/(?:chat\/completions|models(?:\/[^/?]+)?)|(?:v1\/)?(?:props|version)))(?:\?|$)/;
type ScopedChatToolId = (typeof scopedChatTools)[number]['id'];
const scopes = new WeakMap<IncomingMessage, ScopedChatToolId>();

export function rewriteCodingToolUrl(request: IncomingMessage): string {
  const url = request.url ?? '/';
  const match = scopedChatPath.exec(url);
  if (!match) {
    return url;
  }

  const [, id, path] = match;
  const tool = scopedChatTools.find((entry) => entry.id === id);
  const method = path === '/v1/chat/completions' ? 'POST' : 'GET';
  if (request.method !== method || !tool) {
    return url;
  }

  const scope = codingToolChatScope(tool.id);
  scopes.set(request, tool.id);
  return url.slice(scope.length);
}

export function codingToolAuditUrl(request: IncomingMessage, url: string): string {
  const client = codingToolRequestClient(request);
  return client === undefined ? url : `${codingToolChatScope(client)}${url}`;
}

export function codingToolRequestClient(request: IncomingMessage): ScopedChatToolId | undefined {
  return scopes.get(request);
}
