import type {
  ConnectionProfileSaveInput,
  ConnectionProfileView,
} from '../connection-profiles/connection-profiles.schema';
import { getBuiltinCodingTool } from '../connection-profiles/builtin-coding-tools';

export function gatewayToolOptions(client: ConnectionProfileView['client']) {
  const tool = getBuiltinCodingTool(client);
  return {
    client,
    ...tool.connections[0],
    version: tool.defaultVersion ?? null,
    discoverModels: tool.discoversModels ?? false,
    dshProfile: tool.defaultDshProfile ?? null,
  } satisfies Partial<ConnectionProfileSaveInput>;
}
