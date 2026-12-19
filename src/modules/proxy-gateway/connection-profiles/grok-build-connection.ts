import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { hasErrorCode } from '@/shared/errors/error-guards';
import type { ClientConfigValue } from '../agent-tools/client-config-document';
import { getContextWindow, getDeclaredModelCapabilities } from '../antigravity/ModelSpecs';
import { ConnectionProfileError, type ConnectionProfileView } from './connection-profiles.schema';

export async function grokBuildConfigPath(): Promise<string> {
  const configured = process.env.GROK_HOME?.trim() || process.env.GROKBUILD_HOME?.trim();
  if (configured) {
    return resolve(configured, 'config.toml');
  }

  const home = homedir();
  const primary = join(home, '.grok');
  for (const directory of [primary, join(home, '.grokbuild')]) {
    try {
      if ((await stat(directory)).isDirectory()) {
        return join(directory, 'config.toml');
      }
    } catch (cause) {
      if (!hasErrorCode(cause, 'ENOENT')) {
        throw new ConnectionProfileError('read-failed', cause);
      }
    }
  }
  return join(primary, 'config.toml');
}

export function writeGrokBuildConnectionFields(
  profile: ConnectionProfileView,
  provider: string,
  baseUrl: string,
  key: string,
  set: (path: string[], value: ClientConfigValue) => void,
): void {
  for (const model of new Set(profile.models)) {
    const capabilities = getDeclaredModelCapabilities(model);
    set(['model', `${provider}-${model}`], {
      model,
      name: model,
      base_url: baseUrl,
      api_backend: 'responses',
      api_key: key,
      context_window: getContextWindow(model),
      ...(capabilities && { image_input: capabilities.imageInput }),
    });
  }
  if (profile.activateModel) {
    set(['models', 'default'], `${provider}-${profile.activateModel}`);
  }
}
