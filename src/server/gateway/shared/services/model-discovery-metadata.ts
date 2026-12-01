import {
  getContextWindow,
  getMaxOutputTokens,
} from '../../../../modules/proxy-gateway/antigravity/ModelSpecs';
import { getServerConfig } from '@/server/server-config';
import type { AccountLeaseService } from '../../modules/account-lease/account-lease.service';
import { ModelRoutingService } from './model-routing.service';
import { RetiredModelError } from '../../common/exceptions/retired-model.exception';
import { NoAvailableAdaptiveModelError } from './adaptive-model-routing';

type ModelDiscoverySource = Partial<
  Pick<AccountLeaseService, 'getModelDiscoveryCapabilities' | 'getAvailableAdaptiveModels'>
>;

function readPhysicalModelMetadata(
  model: string,
  source: ModelDiscoverySource | undefined,
  allowBuiltInFallback: boolean,
) {
  const { missingRegisteredRoute, ...capabilities } =
    source?.getModelDiscoveryCapabilities?.(model, allowBuiltInFallback) ?? {};
  return {
    missingRegisteredRoute,
    metadata: {
      context: capabilities.max_input_tokens ?? getContextWindow(model),
      output: capabilities.max_output_tokens ?? getMaxOutputTokens(model),
      capabilities,
    },
  };
}

export type ModelDiscoveryMetadata = ReturnType<typeof readPhysicalModelMetadata>['metadata'];

export function modelTokenLimitFields(context: number, output: number) {
  return {
    context_length: context,
    max_context_length: context,
    max_input_tokens: context,
    input_token_limit: context,
    max_model_len: context,
    // In gateway model metadata this alias describes input capacity.
    max_tokens: context,
    max_completion_tokens: output,
    max_output_tokens: output,
    output_token_limit: output,
  };
}

/** Unavailable opt-in policies disappear from discovery; unrelated errors remain visible. */
export function tryResolveModelDiscoveryMetadata(
  model: string,
  source?: ModelDiscoverySource,
  config = getServerConfig(),
  preservePhysicalModel = false,
): ModelDiscoveryMetadata | undefined {
  try {
    const route = new ModelRoutingService().resolveModelRoute(model, config, {
      getAvailableModels: () => source?.getAvailableAdaptiveModels?.() ?? new Set(),
    });
    const physicalTarget = route.source === 'configured' || route.source === 'dynamic-legacy';
    const { metadata, missingRegisteredRoute } = readPhysicalModelMetadata(
      route.resolvedModel,
      source,
      physicalTarget,
    );
    if (!config?.only_raw_quota_models && missingRegisteredRoute) {
      return undefined;
    }
    return metadata;
  } catch (error) {
    if (error instanceof RetiredModelError) {
      return undefined;
    }
    if (error instanceof NoAvailableAdaptiveModelError) {
      // A hidden alias must not erase a physical ID advertised independently by the pool.
      return preservePhysicalModel
        ? readPhysicalModelMetadata(model, source, false).metadata
        : undefined;
    }
    throw error;
  }
}
