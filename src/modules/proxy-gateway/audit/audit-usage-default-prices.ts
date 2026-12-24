import type { UsagePrice } from './usage-overview.schema';

type TokenRates = [input: number, output: number, cachedInput: number];

function forModels(
  models: string[],
  [inputPerMillion, outputPerMillion, cachedPerMillion]: TokenRates,
) {
  return models.map((model) => ({ model, inputPerMillion, outputPerMillion, cachedPerMillion }));
}

function referencePrices(asOf?: number): Required<UsagePrice>[] {
  const introductoryPro = asOf !== undefined && asOf < Date.UTC(2026, 11, 1);
  const introductoryFlash = asOf !== undefined && asOf < Date.UTC(2027, 0, 1);
  return [
    // Standard rates. These gateway variants have the same public model and differ in thinking.
    // https://cloud.google.com/model-garden/pricing#gemini-4
    ...forModels(
      [
        'gemini-4-carbon',
        'gemini-4-argon',
        'gemini-4-argon-low',
        'gemini-4-argon-medium',
        'gemini-4-argon-high',
      ],
      introductoryPro ? [2, 10, 0.1] : [4, 20, 0.2],
    ),
    ...forModels(
      ['gemini-4-neon', 'gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high'],
      [1.5, 7.5, 0.075],
    ),
    // Local records may use short public aliases without the generation prefix.
    // Keep those aliases aligned with their corresponding model variants so
    // usage is included consistently in the estimate.
    ...forModels(
      ['gemini-neon', 'gemini-neon-low', 'gemini-neon-medium', 'gemini-neon-high'],
      [1.5, 7.5, 0.075],
    ),
    ...forModels(
      [
        'gemini-4-hydrogen',
        'gemini-4-hydrogen-low',
        'gemini-4-hydrogen-medium',
        'gemini-4-hydrogen-high',
      ],
      [0.75, 3.75, 0.0375],
    ),
    ...forModels(
      ['gemini-hydrogen', 'gemini-hydrogen-medium', 'gemini-hydrogen-high', 'gemini-hydrogen-low'],
      [0.75, 3.75, 0.0375],
    ),
    ...forModels(
      ['gemini-helium', 'gemini-helium-medium', 'gemini-helium-high', 'gemini-helium-low'],
      [0.75, 3.75, 0.0375],
    ),
    // Introductory rates through December 31, 2026, then standard rates.
    // https://cloud.google.com/model-garden/pricing#gemini-3
    // https://cloud.google.com/model-garden/pricing
    ...forModels(
      [
        'gemini-3.8-flash',
        'gemini-3.8-flash-low',
        'gemini-3.8-flash-medium',
        'gemini-3.8-flash-high',
        'gemini-3.8-flash-tiered',
        'gemini-3.7-flash',
        'gemini-3.7-flash-low',
        'gemini-3.7-flash-medium',
        'gemini-3.7-flash-high',
        'gemini-3.7-flash-tiered',
        'gemini-3.6-flash',
        'gemini-3.6-flash-low',
        'gemini-3.6-flash-medium',
        'gemini-3.6-flash-high',
        'gemini-3.6-flash-tiered',
      ],
      introductoryFlash ? [0.75, 3.75, 0.075] : [1.5, 7.5, 0.15],
    ),
    // Gemini 3 Flash Preview is a separate model from Gemini 3.5 Flash.
    // https://aistudio.google.com/docs/pricing#gemini-3-flash-preview
    ...forModels(
      [
        'gemini-3-flash',
        'gemini-3-flash-preview',
        'gemini-3-flash-agent',
        'internal-background-task',
      ],
      [0.5, 3, 0.05],
    ),
    // Standard tier for prompts up to 200K tokens. Larger prompt tiers are not
    // representable by the fixed per-model catalog shape used by this view.
    // https://aistudio.google.com/docs/pricing#gemini-3.1-pro-preview
    ...forModels(
      [
        'gemini-3.1-pro',
        'gemini-3.1-pro-preview',
        'gemini-3.1-pro-low',
        'gemini-3.1-pro-high',
        'gemini-3-pro-preview',
        'gemini-3-pro-low',
      ],
      [2, 12, 0.2],
    ),
    ...forModels(
      [
        'gemini-3.5-flash',
        'gemini-3.5-flash-extra-low',
        'gemini-3.5-flash-low',
        'gemini-3.5-flash-medium',
        'gemini-3.5-flash-high',
      ],
      [1.5, 9, 0.15],
    ),
    // Text and image input reference. Audio input has its own tariff.
    ...forModels(['gemini-3.1-flash-lite'], [0.25, 1.5, 0.025]),
    // https://platform.claude.com/docs/en/about-claude/pricing#model-pricing
    ...forModels(
      ['claude-opus-5-5', 'claude-opus-5-5-medium', 'claude-opus-5-5-high'],
      [4, 20, 0.2],
    ),
    ...forModels(
      ['claude-sonnet-5-5', 'claude-sonnet-5-5-low', 'claude-sonnet-5-5-high'],
      [2, 10, 0.1],
    ),
    ...forModels(
      [
        'claude-opus-4-6',
        'claude-opus-4-6-thinking',
        'claude-opus-4-5',
        'claude-opus-4-5-thinking',
        'claude-opus-4-5-20251101',
      ],
      [5, 25, 0.5],
    ),
    ...forModels(
      [
        'claude-sonnet-4-6',
        'claude-sonnet-4-6-thinking',
        'claude-sonnet-4-5',
        'claude-sonnet-4-5-thinking',
        'claude-sonnet-4-5-20250929',
      ],
      [3, 15, 0.3],
    ),
    ...forModels(['claude-haiku-4-5', 'claude-haiku-4-5-20251001'], [1, 5, 0.1]),
  ];
}

const standardPrices = new Map(referencePrices().map((price) => [price.model, price]));

/** Session estimates use standard rates regardless of introductory price periods. */
export function getStandardUsagePrice(model: string): Readonly<Required<UsagePrice>> | undefined {
  return standardPrices.get(model);
}

/** Public API reference rates in USD per million tokens at the selected date. */
export function resolveUsagePrices(overrides: UsagePrice[], asOf: number): UsagePrice[] {
  const defaults = referencePrices(asOf);
  const overridden = new Set(overrides.map(({ model }) => model));
  return [...defaults.filter(({ model }) => !overridden.has(model)), ...overrides];
}
