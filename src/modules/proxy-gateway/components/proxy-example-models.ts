import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import {
  getConfiguredModelMapping,
  getPublishedModelMapping,
} from '@/modules/config/model-aliases';
import type { ServiceConfigSnapshot } from '@/modules/config/service-config.schema';
import {
  getAllDynamicModels,
  getModelCatalogFallbackIds,
  getPublicModelDisplayName,
  getPublicModelIdForDisplayName,
} from '../antigravity/model-catalog';
import { isRetiredModel } from '../antigravity/retired-models';

export interface ProxyExampleModel {
  id: string;
  name: string;
}

type ProxyExampleAccount = Pick<CloudAccountView, 'quota'>;
type QuickClientAccount = Pick<
  CloudAccountView,
  'proxy_enabled' | 'status_reason' | 'quota' | 'health'
>;
type CatalogConfig = Pick<
  ServiceConfigSnapshot['proxy'],
  'model_aliases' | 'custom_mapping' | 'anthropic_mapping' | 'only_raw_quota_models'
>;

function normalizeId(id: string): string {
  return id
    .trim()
    .replace(/^models\//iu, '')
    .toLowerCase();
}

export function disambiguateModelList<T extends { id: string; name: string }>(
  models: readonly T[],
): T[] {
  const nameCounts = new Map<string, number>();
  for (const model of models) {
    const key = model.name.trim().toLowerCase();
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }

  return models.map((model) => {
    const key = model.name.trim().toLowerCase();
    const count = nameCounts.get(key) ?? 0;
    if (count > 1 && !model.name.toLowerCase().includes(model.id.toLowerCase())) {
      return {
        ...model,
        name: `${model.name} (${model.id})`,
      };
    }
    return model;
  });
}

export function readAccountQuotaModels(account: ProxyExampleAccount | undefined) {
  return Object.entries(account?.quota?.models ?? {}).flatMap(([rawId, quota]) => {
    const id = normalizeId(rawId);
    return id
      ? [{ id, displayName: quota.display_name?.trim(), quotaPercentage: quota.percentage }]
      : [];
  });
}

function publicModelId(id: string, displayName: string | undefined, onlyRaw: boolean): string {
  return onlyRaw || isRetiredModel(id) ? id : (getPublicModelIdForDisplayName(displayName) ?? id);
}

export function buildProxyModelOptions(
  accounts: readonly ProxyExampleAccount[],
  config?: CatalogConfig,
): ProxyExampleModel[] {
  const onlyRaw = config?.only_raw_quota_models ?? false;
  const names = new Map<string, string | undefined>();

  for (const account of accounts) {
    for (const { id, displayName } of readAccountQuotaModels(account)) {
      const publicId = publicModelId(id, displayName, onlyRaw);
      names.set(publicId, displayName || names.get(publicId));
    }
  }

  const candidates = names.size || onlyRaw ? [...names.keys()] : getModelCatalogFallbackIds();
  const published = new Set(
    getAllDynamicModels(getPublishedModelMapping(config), candidates, onlyRaw),
  );
  const ordered = [...new Set([...candidates, ...published])].filter((id) => published.has(id));
  return disambiguateModelList(
    ordered.map((id) => ({ id, name: names.get(id) ?? getPublicModelDisplayName(id) ?? id })),
  );
}

export function quickClientModels(
  accounts: readonly QuickClientAccount[],
  catalog: readonly ProxyExampleModel[],
  config?: CatalogConfig,
): string[] {
  const onlyRaw = config?.only_raw_quota_models ?? false;
  const eligible = new Set<string>();
  for (const account of accounts) {
    if (
      !account.proxy_enabled ||
      account.status_reason ||
      account.quota?.is_forbidden ||
      account.health?.oauth?.refresh_blocked ||
      account.health?.validation ||
      account.health?.service_disabled
    ) {
      continue;
    }
    for (const { id, displayName, quotaPercentage } of readAccountQuotaModels(account)) {
      if (quotaPercentage > 0 && !isRetiredModel(id)) {
        eligible.add(id);
        eligible.add(publicModelId(id, displayName, onlyRaw));
      }
    }
  }
  const configured = getConfiguredModelMapping(config);
  return catalog
    .filter(({ id }) => {
      const target = Object.hasOwn(configured, id) ? configured[id] : id;
      return (
        eligible.has(normalizeId(target)) &&
        !isImageProxyExampleModel(id) &&
        !isImageProxyExampleModel(target)
      );
    })
    .map(({ id }) => id)
    .sort();
}

export function isImageProxyExampleModel(modelId: string): boolean {
  return modelId.toLowerCase().includes('image');
}

export function isProxyExampleModelVisible(
  modelId: string,
  visibilitySettings: Record<string, boolean>,
): boolean {
  const normalizedModelId = normalizeId(modelId);
  const visibilityEntry = Object.entries(visibilitySettings).find(
    ([configuredModelId]) => normalizeId(configuredModelId) === normalizedModelId,
  );
  return visibilityEntry?.[1] !== false;
}
