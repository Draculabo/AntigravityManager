import { getPublishedModelMapping } from '@/modules/config/model-aliases';
import { getOpenAICompatibleModels } from '@/modules/proxy-gateway/antigravity/model-catalog';
import { getServerConfig } from '@/server/server-config';
import type { AccountLeaseService } from '../account-lease/account-lease.service';
import {
  modelTokenLimitFields,
  tryResolveModelDiscoveryMetadata,
} from '../../shared/services/model-discovery-metadata';

const MODEL_LIST_CREATED_AT = 1770652800;
const MODEL_LIST_OWNER = 'antigravity';

export interface OpenAIModelMetadata {
  id: string;
  object: 'model';
  created: number;
  owned_by: string;
  context_length: number;
  max_context_length: number;
  max_input_tokens: number;
  input_token_limit: number;
  max_model_len: number;
  max_tokens: number;
  max_completion_tokens: number;
  max_output_tokens: number;
  output_token_limit: number;
  display_name?: string;
  thinking_budget?: number;
  recommended?: boolean;
  supported_mime_types?: Readonly<Record<string, boolean>>;
  supports_images?: boolean;
  supports_thinking?: boolean;
  capability_source?: 'provider-catalog';
}

type ModelCatalogSource = Pick<
  AccountLeaseService,
  'getAllRawQuotaModels' | 'getAllCollectedModels'
> &
  Partial<
    Pick<AccountLeaseService, 'getModelDiscoveryCapabilities' | 'getAvailableAdaptiveModels'>
  >;

/** One request-local catalog keeps list, retrieve and probes on the same model policy. */
export function readOpenAIModelCatalog(
  source?: ModelCatalogSource,
  includeUnavailable = false,
): OpenAIModelMetadata[] {
  const config = getServerConfig();
  const mapping = getPublishedModelMapping(config);
  const onlyRaw = config?.only_raw_quota_models ?? false;
  const dynamicIds = onlyRaw ? source?.getAllRawQuotaModels() : source?.getAllCollectedModels();
  const physicalIds = new Set(dynamicIds);

  return getOpenAICompatibleModels(mapping, physicalIds, onlyRaw).flatMap((id) => {
    const metadata =
      tryResolveModelDiscoveryMetadata(id, source, config, physicalIds.has(id)) ??
      (includeUnavailable
        ? tryResolveModelDiscoveryMetadata(
            id,
            {
              getModelDiscoveryCapabilities: (model, physicalTarget) =>
                source?.getModelDiscoveryCapabilities?.(model, physicalTarget) ?? {},
              getAvailableAdaptiveModels: () =>
                source?.getAvailableAdaptiveModels?.(undefined, true) ?? new Set(),
            },
            config,
            physicalIds.has(id),
          )
        : undefined);
    if (!metadata) {
      return [];
    }
    const { context, output, capabilities } = metadata;
    return [
      {
        id,
        object: 'model',
        created: MODEL_LIST_CREATED_AT,
        owned_by: MODEL_LIST_OWNER,
        ...capabilities,
        ...modelTokenLimitFields(context, output),
        ...(Object.keys(capabilities).length
          ? { capability_source: 'provider-catalog' as const }
          : {}),
      },
    ];
  });
}

export function modelNotFoundError(model: string) {
  return {
    error: {
      code: 'model_not_found',
      message: `The model '${model}' does not exist or you do not have access to it.`,
      param: 'model',
      type: 'invalid_request_error',
    },
  };
}
