import { isRetiredModel } from './retired-models';

const publicPresets = {
  'gemini-4-argon': 'Gemini 4 Argon',
  'gemini-4-argon-low': 'Gemini 4 Argon (Low)',
  'gemini-4-argon-medium': 'Gemini 4 Argon (Medium)',
  'gemini-4-argon-high': 'Gemini 4 Argon (High)',
  'gemini-3.8-flash-low': 'Gemini 3.8 Flash (Low)',
  'gemini-3.8-flash-medium': 'Gemini 3.8 Flash (Medium)',
  'gemini-3.8-flash-high': 'Gemini 3.8 Flash (High)',
  'gemini-3.7-flash-low': 'Gemini 3.7 Flash (Low)',
  'gemini-3.7-flash-medium': 'Gemini 3.7 Flash (Medium)',
  'gemini-3.7-flash-high': 'Gemini 3.7 Flash (High)',
  'gemini-3.5-flash-medium': 'Gemini 3.5 Flash (Medium)',
  'gemini-3.5-flash-high': 'Gemini 3.5 Flash (High)',
  'gemini-3.5-flash-low': 'Gemini 3.5 Flash (Low)',
  'gemini-3.1-pro-low': 'Gemini 3.1 Pro (Low)',
  'claude-sonnet-4-6-thinking': 'Claude Sonnet 4.6 (Thinking)',
  'claude-opus-4-6-thinking': 'Claude Opus 4.6 (Thinking)',
  'gpt-oss-120b-medium': 'GPT-OSS 120B (Medium)',
};

const imageBase = 'gemini-3-pro-image';
const imageResolutions = ['', '-2k', '-4k'];
const imageRatios = ['', '-1x1', '-4x3', '-3x4', '-16x9', '-9x16', '-21x9'];

const fallbackNames: ReadonlyMap<string, string> = new Map([
  ...Object.entries(publicPresets),
  ['gemini-3.7-flash', 'Gemini 3.7 Flash'],
  ['gemini-3.7-flash-tiered', 'Gemini 3.7 Flash (Tiered)'],
  ['gemini-3-flash', 'Gemini 3 Flash'],
  ['gemini-3.1-flash-image', 'Gemini 3.1 Flash Image'],
  [imageBase, 'Gemini 3 Pro Image'],
]);

const compatibilityNames: ReadonlyMap<string, string> = new Map([
  ['gemini-3.6-flash', 'Gemini 3.6 Flash'],
  ['gemini-3.6-flash-tiered', 'Gemini 3.6 Flash (Tiered)'],
  ['gemini-3.6-flash-low', 'Gemini 3.6 Flash (Low)'],
  ['gemini-3.6-flash-medium', 'Gemini 3.6 Flash (Medium)'],
  ['gemini-3.6-flash-high', 'Gemini 3.6 Flash (High)'],
]);

const observedModelNames: ReadonlyMap<string, string> = new Map([
  ['claude-sonnet-4-6', 'Claude Sonnet 4.6'],
  ['claude-opus-5-5', 'Claude Opus 5.5'],
  ['claude-opus-5-5-high', 'Claude Opus 5.5 (High)'],
  ['claude-opus-5-5-medium', 'Claude Opus 5.5 (Medium)'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
  ['claude-sonnet-5-5-low', 'Claude Sonnet 5.5 (Low)'],
  ['claude-sonnet-5-5-high', 'Claude Sonnet 5.5 (High)'],
  ['gemini-3.8-flash', 'Gemini 3.8 Flash'],
  ['gemini-4-carbon', 'Gemini 4 Carbon'],
  ['gemini-4-hydrogen', 'Gemini 4 Hydrogen'],
  ['gemini-4-hydrogen-low', 'Gemini 4 Hydrogen (Low)'],
  ['gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen (Medium)'],
  ['gemini-4-hydrogen-high', 'Gemini 4 Hydrogen (High)'],
  ['gemini-4-neon', 'Gemini 4 Neon'],
  ['gemini-4-neon-low', 'Gemini 4 Neon (Low)'],
  ['gemini-4-neon-medium', 'Gemini 4 Neon (Medium)'],
  ['gemini-4-neon-high', 'Gemini 4 Neon (High)'],
  ['gemini-neon', 'Gemini Neon'],
  ['gemini-neon-low', 'Gemini Neon (Low)'],
  ['gemini-neon-medium', 'Gemini Neon (Medium)'],
  ['gemini-neon-high', 'Gemini Neon (High)'],
  ['gemini-hydrogen', 'Gemini Hydrogen'],
  ['gemini-hydrogen-low', 'Gemini Hydrogen (Low)'],
  ['gemini-hydrogen-medium', 'Gemini Hydrogen (Medium)'],
  ['gemini-hydrogen-high', 'Gemini Hydrogen (High)'],
  ['gemini-helium', 'Gemini Helium'],
  ['gemini-helium-low', 'Gemini Helium (Low)'],
  ['gemini-helium-medium', 'Gemini Helium (Medium)'],
  ['gemini-helium-high', 'Gemini Helium (High)'],
]);

const publicIdByDisplayName = new Map(
  Object.entries(publicPresets).map(([id, name]) => [name.toLowerCase(), id]),
);

export function getPublicModelIdForDisplayName(displayName: unknown): string | undefined {
  return typeof displayName === 'string'
    ? publicIdByDisplayName.get(displayName.trim().toLowerCase())
    : undefined;
}

export function getPublicModelDisplayName(id: string): string | undefined {
  return fallbackNames.get(id) ?? compatibilityNames.get(id) ?? observedModelNames.get(id);
}

export function getModelCatalogFallbackIds(): string[] {
  return [...fallbackNames.keys()];
}

export function getAllDynamicModels(
  customMapping: Record<string, string> = {},
  dynamicModelIds?: Iterable<string>,
  onlyRawQuotaModels = false,
): string[] {
  const modelIds = new Set<string>();
  for (const candidate of dynamicModelIds ?? []) {
    if (typeof candidate === 'string' && candidate.trim()) {
      modelIds.add(candidate.trim());
    }
  }

  if (onlyRawQuotaModels) {
    return [...modelIds].filter((id) => !isRetiredModel(id)).sort();
  }

  if (modelIds.size === 0) {
    for (const modelId of [...fallbackNames.keys(), ...compatibilityNames.keys()]) {
      modelIds.add(modelId);
    }
    for (const resolution of imageResolutions) {
      for (const ratio of imageRatios) {
        modelIds.add(`${imageBase}${resolution}${ratio}`);
      }
    }
  }

  const published = new Set([...modelIds].filter((id) => !isRetiredModel(id)));
  for (const [alias, target] of Object.entries(customMapping)) {
    if (isRetiredModel(target)) {
      published.delete(alias);
    } else {
      published.add(alias);
    }
  }
  return [...published].sort();
}

export function getOpenAICompatibleModels(
  customMapping: Record<string, string> = {},
  dynamicModelIds?: Iterable<string>,
  onlyRawQuotaModels = false,
): string[] {
  const modelIds = getAllDynamicModels(customMapping, dynamicModelIds, onlyRawQuotaModels);
  return onlyRawQuotaModels ? modelIds : modelIds.filter((id) => !/(^|-)image($|-)/iu.test(id));
}
