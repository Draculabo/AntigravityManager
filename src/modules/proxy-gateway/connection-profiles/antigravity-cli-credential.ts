import { join } from 'node:path';
import { z } from 'zod';
import { isProxyAccountAvailable } from '@/modules/cloud-account/public-main';
import { getNestServerStatus } from '@/server/main';
import { getAgentDir } from '@/shared/platform/paths';
import { gatewayUserTokenOwner } from '../user-tokens/gateway-user-token-owner.service';
import type { GatewayUserTokenSettings } from '../user-tokens/gateway-user-token.schema';
import { getGatewayUserTokenStore } from '../user-tokens/gateway-user-token.store';
import { readConnectionFile } from './connection-profile-native';
import { ConnectionProfileError } from './connection-profiles.schema';

const targetSchema = z.strictObject({ accountId: z.uuid() });

export async function requireAntigravityCliTarget(baseUrl: string): Promise<string> {
  try {
    const url = new URL(baseUrl);
    const status = await getNestServerStatus();
    if (
      !status.running ||
      url.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      Number(url.port || 80) !== status.port ||
      !/^\/(?:v1beta\/?)?$/u.test(url.pathname)
    ) {
      throw new ConnectionProfileError('account-lock-required');
    }
    const path = join(getAgentDir(), 'antigravity-cli-account.json');
    const source = await readConnectionFile(path);
    const target = targetSchema.parse(source === null ? null : JSON.parse(source));
    if (!(await isProxyAccountAvailable(target.accountId))) {
      throw new ConnectionProfileError('account-lock-required');
    }
    return target.accountId;
  } catch (cause) {
    if (cause instanceof ConnectionProfileError && cause.code === 'account-lock-required') {
      throw cause;
    }
    throw new ConnectionProfileError('account-lock-required', cause);
  }
}

export function isAntigravityCliCredential(key: string | null, accountId: string): key is string {
  if (!key) {
    return false;
  }
  const decision = getGatewayUserTokenStore().authenticate(key);
  return decision.kind === 'accepted' && decision.token.accountId === accountId;
}

export async function createAntigravityCliCredential(accountId: string) {
  const settings: GatewayUserTokenSettings = {
    name: 'Antigravity CLI',
    description: 'Local connection profile',
    accountId,
    enabled: true,
    expiresAt: null,
    models: null,
    allowedCidrs: ['127.0.0.1', '::1'],
    requestsPerMinute: null,
    tokenBudget: null,
  };
  const issued = await gatewayUserTokenOwner.create(settings);
  const disable = () =>
    gatewayUserTokenOwner.update({
      id: issued.token.id,
      settings: { ...settings, enabled: false },
    });
  if (issued.token.accountId !== accountId) {
    await disable();
    throw new ConnectionProfileError('account-lock-required');
  }
  return { secret: issued.secret, disable };
}
