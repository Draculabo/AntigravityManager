import type { CoreRpcClient } from '@/core/rpc/client';
import {
  gatewayUserTokenOwner,
  type GatewayUserTokenOperations,
} from '../user-tokens/gateway-user-token-owner.service';

let selected: GatewayUserTokenOperations = gatewayUserTokenOwner;

export function selectGatewayUserTokenAdapter(
  selection:
    | { mode: 'desktop-embedded' }
    | { mode: 'standalone-core'; client: Pick<CoreRpcClient, 'userTokens'> },
): void {
  selected =
    selection.mode === 'desktop-embedded' ? gatewayUserTokenOwner : selection.client.userTokens;
}

export function getGatewayUserTokenAdapter(): GatewayUserTokenOperations {
  return selected;
}
