import type {
  ClientConfigDocument,
  ClientConfigValue,
} from '../agent-tools/client-config-document';
import {
  getContextWindow,
  getDeclaredModelCapabilities,
  getMaxOutputTokens,
  getThinkingBudget,
} from '../antigravity/ModelSpecs';
import { ConnectionProfileError, type ConnectionProfileView } from './connection-profiles.schema';

export function writeDroidFields(
  profile: ConnectionProfileView,
  provider: string,
  baseUrl: string,
  key: string,
  set: (path: string[], value: ClientConfigValue) => void,
): void {
  if (key.includes('${')) {
    throw new ConnectionProfileError('invalid-config');
  }
  const v1 = baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`;
  const anthropicBase = v1.slice(0, -3);
  set(
    ['customModelsByOwner', `custom:${provider}-`],
    [...new Set(profile.models)].map((model) => {
      const anthropic = model.startsWith('claude-');
      const capabilities = getDeclaredModelCapabilities(model);
      const maxOutputTokens = getMaxOutputTokens(model);
      const thinkingMaxTokens =
        anthropic && model.includes('thinking') ? getThinkingBudget(model) : 0;
      return {
        id: `custom:${provider}-${model}`,
        model,
        displayName: `${model} (Antigravity Manager)`,
        baseUrl: anthropic ? anthropicBase : v1,
        apiKey: key,
        provider: anthropic ? 'anthropic' : 'generic-chat-completion-api',
        maxContextLimit: getContextWindow(model),
        maxOutputTokens,
        ...(capabilities && { noImageSupport: !capabilities.imageInput }),
        ...(thinkingMaxTokens > 0 &&
          thinkingMaxTokens < maxOutputTokens && {
            enableThinking: true,
            thinkingMaxTokens,
          }),
      };
    }),
  );
}

/** Keep one profile's models as a receipt field without replacing another profile's entries. */
export function droidConnectionDocument(document: ClientConfigDocument): ClientConfigDocument {
  const modelsPath = ['customModels'];
  function entries() {
    const value = document.get(modelsPath) ?? [];
    if (!Array.isArray(value)) {
      throw new ConnectionProfileError('invalid-config');
    }
    return value;
  }
  function belongsTo(entry: ClientConfigValue, prefix: string): boolean {
    return (
      entry !== null &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      typeof entry.id === 'string' &&
      entry.id.startsWith(prefix)
    );
  }
  return {
    get(path) {
      if (path[0] !== 'customModelsByOwner') {
        return document.get(path);
      }
      const owned = entries().filter((entry) => belongsTo(entry, path[1]));
      return owned.length ? owned : undefined;
    },
    set(path, value) {
      if (path[0] !== 'customModelsByOwner') {
        document.set(path, value);
        return;
      }
      if (value !== undefined && !Array.isArray(value)) {
        throw new ConnectionProfileError('invalid-config');
      }
      const retained = entries().filter((entry) => !belongsTo(entry, path[1]));
      document.set(modelsPath, [...retained, ...(value ?? [])]);
    },
    render: document.render,
  };
}
