import { beforeEach, describe, expect, it } from 'vitest';

import { getPublishedModelMapping } from '@/modules/config/model-aliases';
import { DEFAULT_APP_CONFIG, type ProxyConfig } from '@/modules/config/types';
import {
  getAllDynamicModels,
  getOpenAICompatibleModels,
} from '@/modules/proxy-gateway/antigravity/model-catalog';
import { ModelRoutingService } from '@/server/gateway/shared/services/model-routing.service';
import { setServerConfig } from '@/server/server-config';

/**
 * Publication and generation project the same configured routes independently. Existing exact
 * aliases remain published by default, and legacy maps retain the same routing targets.
 */
function proxyConfig(overrides: Partial<ProxyConfig>): ProxyConfig {
  return { ...DEFAULT_APP_CONFIG.proxy, ...overrides };
}

const QUOTA_MODELS = ['gemini-3-pro', 'gemini-3-flash'];

describe('model catalogs and routing agree about aliases', () => {
  beforeEach(() => {
    setServerConfig(DEFAULT_APP_CONFIG.proxy);
  });

  it('advertises an enabled alias on both catalogs and routes it to the same target', () => {
    const config = proxyConfig({
      model_aliases: [{ alias: 'my-fast', target: 'gemini-3-flash', enabled: true }],
    });
    setServerConfig(config);

    const mapping = getPublishedModelMapping(config);

    expect(getOpenAICompatibleModels(mapping, QUOTA_MODELS)).toContain('my-fast');
    expect(getAllDynamicModels(mapping, QUOTA_MODELS)).toContain('my-fast');
    expect(new ModelRoutingService().resolveModelRoute('my-fast')).toMatchObject({
      resolvedModel: 'gemini-3-flash',
      source: 'configured',
    });
  });

  it('drops a retired alias from both catalogs and stops routing it', () => {
    const config = proxyConfig({
      model_aliases: [{ alias: 'my-fast', target: 'gemini-3-flash', enabled: false }],
    });
    setServerConfig(config);

    const mapping = getPublishedModelMapping(config);

    expect(getOpenAICompatibleModels(mapping, QUOTA_MODELS)).not.toContain('my-fast');
    expect(getAllDynamicModels(mapping, QUOTA_MODELS)).not.toContain('my-fast');
    // Nothing claims the id any more, so it reaches the upstream unchanged and is journalled.
    expect(new ModelRoutingService().resolveModelRoute('my-fast')).toMatchObject({
      resolvedModel: 'my-fast',
      source: 'miss',
    });
  });

  it('advertises an alias that only the legacy Anthropic map declares', () => {
    // Before the shared projection this was the asymmetry: the router honoured
    // `anthropic_mapping`, both catalogs ignored it, so the alias worked but was invisible.
    const config = proxyConfig({
      anthropic_mapping: { 'my-claude-alias': 'gemini-3-pro' },
    });
    setServerConfig(config);

    const mapping = getPublishedModelMapping(config);

    expect(getOpenAICompatibleModels(mapping, QUOTA_MODELS)).toContain('my-claude-alias');
    expect(new ModelRoutingService().resolveModelRoute('my-claude-alias')).toMatchObject({
      resolvedModel: 'gemini-3-pro',
      source: 'configured',
    });
  });

  it('lists the account catalog without injecting presets or publishing retired targets', () => {
    const mapping = {
      'gemini-2.5-flash': 'gemini-3.8-flash-high',
      'retired-target': 'claude-sonnet-4-5',
    };
    const models = [
      'gemini-3.8-flash-high',
      'gemini-4-neon-high',
      'claude-opus-5-5-medium',
      'claude-sonnet-4-6',
      'claude-sonnet-4-5',
      'gemini-4-carbon-disabled',
    ];
    expect(getAllDynamicModels(mapping, models)).toEqual([
      'claude-opus-5-5-medium',
      'claude-sonnet-4-6',
      'gemini-2.5-flash',
      'gemini-3.8-flash-high',
      'gemini-4-neon-high',
    ]);
    expect(getAllDynamicModels({}, ['gemini-2.5-flash'])).toEqual([]);
  });
});
