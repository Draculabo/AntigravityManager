import { resolveModelVariant } from '@/modules/proxy-gateway/antigravity/model-variant-registry';
import { getServerConfig } from '@/server/server-config';
import type { AccountLeaseService } from '../../modules/account-lease/account-lease.service';
import { NoAvailableAdaptiveModelError } from './adaptive-model-routing';
import { ModelRoutingService } from './model-routing.service';

export function readModelDetailAvailability(
  model: string,
  accounts?: Pick<
    AccountLeaseService,
    | 'getAllCollectedModels'
    | 'getAllRawQuotaModels'
    | 'getAvailableAdaptiveModels'
    | 'getModelDetailAvailability'
  >,
): ReturnType<AccountLeaseService['getModelDetailAvailability']> {
  if (!accounts) {
    return 'no-accounts';
  }
  const router = new ModelRoutingService();
  const config = getServerConfig();
  const resolve = (models: () => ReadonlySet<string>) =>
    router.resolveModelRoute(model, config, {
      getAvailableModels: models,
    });
  let route: ReturnType<typeof resolve>;
  try {
    route = resolve(() => accounts.getAvailableAdaptiveModels?.() ?? new Set());
  } catch (error) {
    if (!(error instanceof NoAvailableAdaptiveModelError)) {
      throw error;
    }
    const physicalModels = config?.only_raw_quota_models
      ? accounts.getAllRawQuotaModels?.()
      : accounts.getAllCollectedModels?.();
    if (physicalModels?.has(model)) {
      return accounts.getModelDetailAvailability(model, true);
    }
    const admitted = [...(accounts.getAvailableAdaptiveModels?.(undefined, true) ?? [])];
    const exhausted = new Set(
      admitted.filter((id) => accounts.getModelDetailAvailability(id, true) === 'quota-exhausted'),
    );
    try {
      resolve(() => new Set(admitted.filter((id) => !exhausted.has(id))));
      return 'no-accounts';
    } catch (fallbackError) {
      if (!(fallbackError instanceof NoAvailableAdaptiveModelError)) {
        throw fallbackError;
      }
    }
    try {
      resolve(() => exhausted);
      return 'quota-exhausted';
    } catch (fallbackError) {
      if (fallbackError instanceof NoAvailableAdaptiveModelError) {
        return 'no-accounts';
      }
      throw fallbackError;
    }
  }
  const physicalTarget = route.source === 'configured' || route.source === 'dynamic-legacy';
  const variant = resolveModelVariant({ model: route.resolvedModel, physicalTarget });
  return accounts.getModelDetailAvailability(
    variant?.model ?? route.resolvedModel,
    variant !== null || physicalTarget,
  );
}
