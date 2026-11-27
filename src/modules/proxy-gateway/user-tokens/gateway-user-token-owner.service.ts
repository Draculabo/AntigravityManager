import { ConfigManager } from '@/modules/config/ipc/manager';
import { hasConfiguredApiKey } from '@/shared/security/api-key';
import {
  GatewayUserTokenCapacityError,
  getGatewayUserTokenStore,
} from './gateway-user-token.store';
import type {
  GatewayUserTokenErrorCode,
  GatewayUserTokenFilterOption,
  GatewayUserTokenFilterQuery,
  GatewayUserTokenListInput,
  GatewayUserTokenPage,
  GatewayUserTokenRotateInput,
  GatewayUserTokenUpdateInput,
} from './gateway-user-token-owner.schema';
import type {
  GatewayUserTokenSettings,
  GatewayUserTokenSummary,
  IssuedGatewayUserToken,
} from './gateway-user-token.schema';

export interface GatewayUserTokenOperations {
  list(input: GatewayUserTokenListInput): Promise<GatewayUserTokenPage>;
  filterOptions(input: GatewayUserTokenFilterQuery): Promise<GatewayUserTokenFilterOption[]>;
  create(settings: GatewayUserTokenSettings): Promise<IssuedGatewayUserToken>;
  update(input: GatewayUserTokenUpdateInput): Promise<GatewayUserTokenSummary>;
  rotate(input: GatewayUserTokenRotateInput): Promise<IssuedGatewayUserToken>;
}

export class GatewayUserTokenOwnerError extends Error {
  constructor(readonly code: GatewayUserTokenErrorCode) {
    super('Unable to manage gateway user tokens.');
  }
}

function requireConfiguredKey(): void {
  const config = ConfigManager.getCachedConfig() ?? ConfigManager.loadConfig(true);
  if (!hasConfiguredApiKey(config.proxy.api_key)) {
    throw new GatewayUserTokenOwnerError('gateway-key-required');
  }
}

export const gatewayUserTokenOwner: GatewayUserTokenOperations = {
  async list({ offset }) {
    const store = getGatewayUserTokenStore();
    return { rows: store.list(undefined, offset), total: store.count() };
  },
  async filterOptions(input) {
    return getGatewayUserTokenStore().filterOptions(input);
  },
  async create(settings) {
    requireConfiguredKey();
    try {
      return getGatewayUserTokenStore().create(settings);
    } catch (error) {
      if (error instanceof GatewayUserTokenCapacityError) {
        throw new GatewayUserTokenOwnerError('capacity');
      }
      throw error;
    }
  },
  async update({ id, settings }) {
    if (settings.enabled) {
      requireConfiguredKey();
    }
    const token = getGatewayUserTokenStore().update(id, settings);
    if (token === null) {
      throw new GatewayUserTokenOwnerError('not-found');
    }
    return token;
  },
  async rotate({ id }) {
    requireConfiguredKey();
    const issued = getGatewayUserTokenStore().rotate(id);
    if (issued === null) {
      throw new GatewayUserTokenOwnerError('not-found');
    }
    return issued;
  },
};
