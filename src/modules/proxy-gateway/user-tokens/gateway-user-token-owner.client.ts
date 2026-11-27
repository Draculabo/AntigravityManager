import type { RouterClient } from '@orpc/server';
import type { CoreRpcRouter } from '@/core/rpc/router';
import type { GatewayUserTokenOperations } from './gateway-user-token-owner.service';
import {
  gatewayUserTokenFilterOptionsSchema,
  gatewayUserTokenPageSchema,
} from './gateway-user-token-owner.schema';
import {
  gatewayUserTokenSummarySchema,
  issuedGatewayUserTokenSchema,
} from './gateway-user-token.schema';

export function createGatewayUserTokenClient(
  rpc: RouterClient<CoreRpcRouter>['userTokens'],
): GatewayUserTokenOperations {
  return {
    list: async (input) => gatewayUserTokenPageSchema.parse(await rpc.list(input)),
    filterOptions: async (input) =>
      gatewayUserTokenFilterOptionsSchema.parse(await rpc.filterOptions(input)),
    create: async (input) => issuedGatewayUserTokenSchema.parse(await rpc.create(input)),
    update: async (input) => gatewayUserTokenSummarySchema.parse(await rpc.update(input)),
    rotate: async (input) => issuedGatewayUserTokenSchema.parse(await rpc.rotate(input)),
  };
}
