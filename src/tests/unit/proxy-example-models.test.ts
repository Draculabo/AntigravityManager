import { describe, expect, it } from 'vitest';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import type { CloudQuotaModelInfo } from '@/modules/cloud-account/types';
import {
  buildProxyModelOptions,
  disambiguateModelList,
  isImageProxyExampleModel,
  isProxyExampleModelVisible,
  quickClientModels,
} from '@/modules/proxy-gateway/components/proxy-example-models';

function quota(displayName?: string): CloudQuotaModelInfo {
  return {
    percentage: 100,
    resetTime: '',
    display_name: displayName,
  };
}

describe('proxy example models', () => {
  it('uses available quota model entries, normalizes prefixes, and deduplicates ids', () => {
    const models = buildProxyModelOptions([
      {
        quota: {
          models: {
            'models/vendor-preview': quota(),
            'gemini-3-flash': quota(),
            'models/GEMINI-3.1-PRO-HIGH': quota(),
            'gemini-pro-agent': quota(),
          },
        },
      },
      {
        quota: {
          models: {
            'VENDOR-PREVIEW': quota('Vendor Preview'),
          },
        },
      },
    ]);

    expect(models).toEqual([
      { id: 'vendor-preview', name: 'Vendor Preview' },
      { id: 'gemini-3-flash', name: 'Gemini 3 Flash' },
    ]);
  });

  it('offers built-in choices without advertising retired models on cold start', () => {
    const ids = buildProxyModelOptions([]).map((model) => model.id);
    expect(ids).toContain('gemini-4-argon-high');
    expect(ids).toContain('gemini-3.1-flash-image');
    expect(ids).not.toContain('claude-haiku-4-5');
    expect(ids).not.toContain('gemini-3.1-pro-high');
    expect(ids).not.toContain('gemini-3.6-flash-high');
  });

  it('uses provider observations and the gateway alias publication rules for selectors', () => {
    const accounts = [
      {
        quota: {
          models: {
            'models/CLAUDE-OPUS-5-5-HIGH': quota('Claude Opus 5.5 (High)'),
            'gemini-4-hydrogen-high': quota('Gemini 4 Hydrogen (High)'),
            'gemini-3.1-pro-high': quota(),
            'claude-haiku-4-5': quota(),
          },
        },
      },
    ];
    const config = {
      only_raw_quota_models: false,
      custom_mapping: {},
      anthropic_mapping: {},
      model_aliases: [
        { alias: 'private', target: 'gemini-4-hydrogen-high', enabled: true, published: false },
        { alias: 'gemini-2.5-flash', target: 'gemini-4-hydrogen-high', enabled: true },
        { alias: 'retired-target', target: 'gemini-3.1-pro-high', enabled: true },
        { alias: 'disabled', target: 'gemini-4-hydrogen-high', enabled: false },
      ],
    };

    expect(buildProxyModelOptions(accounts, config)).toEqual([
      { id: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)' },
      { id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' },
      { id: 'gemini-2.5-flash', name: 'gemini-2.5-flash' },
    ]);
    expect(
      buildProxyModelOptions(accounts, { ...config, only_raw_quota_models: true }).map(
        ({ id }) => id,
      ),
    ).toEqual(['claude-opus-5-5-high', 'gemini-4-hydrogen-high']);
    expect(buildProxyModelOptions([], { ...config, only_raw_quota_models: true })).toEqual([]);
  });

  it('limits quick configuration to available text models on healthy proxy accounts', () => {
    const accounts: Pick<CloudAccountView, 'proxy_enabled' | 'quota'>[] = [
      {
        proxy_enabled: true,
        quota: {
          models: {
            'models/gemini-4-hydrogen-high': quota('Gemini 4 Hydrogen (High)'),
            'text-model': quota(),
            'gemini-3.1-flash-image': quota(),
            'at-limit': { ...quota(), percentage: 0 },
          },
        },
      },
      { proxy_enabled: false, quota: { models: { 'disabled-model': quota() } } },
    ];
    const catalog = buildProxyModelOptions(accounts);
    expect(catalog.map(({ id }) => id)).toContain('at-limit');
    expect(quickClientModels(accounts, catalog)).toEqual(['gemini-4-hydrogen-high', 'text-model']);

    const config = {
      only_raw_quota_models: false,
      custom_mapping: {},
      anthropic_mapping: {},
      model_aliases: [
        { alias: 'gemini-4-hydrogen-high', target: 'at-limit', enabled: true },
        { alias: 'ready-alias', target: 'text-model', enabled: true },
      ],
    };
    expect(quickClientModels(accounts, buildProxyModelOptions(accounts, config), config)).toEqual([
      'ready-alias',
      'text-model',
    ]);
  });

  it('detects image variants without depending on a fixed suffix', () => {
    expect([
      isImageProxyExampleModel('gemini-3-pro-image'),
      isImageProxyExampleModel('gemini-3-pro-image-4k-16x9'),
      isImageProxyExampleModel('gemini-3.5-flash-high'),
    ]).toEqual([true, true, false]);
  });

  it('matches model visibility by normalized id and keeps missing entries visible', () => {
    expect([
      isProxyExampleModelVisible('gemini-3.7-flash', { 'models/Gemini-3.7-Flash': false }),
      isProxyExampleModelVisible('claude-sonnet-4-6', {
        'models/Gemini-3.7-Flash': false,
      }),
    ]).toEqual([false, true]);
  });

  it('disambiguates colliding display names with their model id', () => {
    const colliding = [
      { id: 'gemini-2.5-flash', name: 'Gemini 3.5 Flash Lite' },
      { id: 'gemini-2.5-flash-lite', name: 'Gemini 3.5 Flash Lite' },
      { id: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro' },
    ];
    expect(disambiguateModelList(colliding)).toEqual([
      { id: 'gemini-2.5-flash', name: 'Gemini 3.5 Flash Lite (gemini-2.5-flash)' },
      { id: 'gemini-2.5-flash-lite', name: 'Gemini 3.5 Flash Lite (gemini-2.5-flash-lite)' },
      { id: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro' },
    ]);
  });
});
