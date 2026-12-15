import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { parse, stringify } from 'smol-toml';
import { afterEach, expect, it, vi } from 'vitest';
import type { ConnectionProfileSaveInput } from '@/modules/proxy-gateway/connection-profiles/connection-profiles.schema';

const fixture = vi.hoisted(() => ({
  directory: '',
  passwordByAccount: new Map<string, string>(),
  allowedAccount: '00000000-0000-4000-8000-000000000001',
  scopedKey: `agm-user-${'a'.repeat(43)}`,
  issue: vi.fn(),
}));

vi.mock('@/shared/platform/paths', async (original) => ({
  ...(await original<typeof import('@/shared/platform/paths')>()),
  getAgentDir: () => fixture.directory,
}));
vi.mock('@/modules/config/service-config.service', () => ({
  serviceConfigService: { revealSecret: async () => ({ value: 'test-manager-key' }) },
}));
vi.mock('@/server/main', () => ({
  getNestServerStatus: async () => ({ running: true, port: 8045 }),
}));
vi.mock('@/modules/cloud-account/public-main', () => ({
  isProxyAccountAvailable: async (id: string) => id === fixture.allowedAccount,
}));
vi.mock('@/modules/proxy-gateway/user-tokens/gateway-user-token-owner.service', () => ({
  gatewayUserTokenOwner: { create: fixture.issue },
}));
vi.mock('@/modules/proxy-gateway/user-tokens/gateway-user-token.store', () => ({
  getGatewayUserTokenStore: () => ({
    authenticate: (key: string) =>
      key === fixture.scopedKey
        ? { kind: 'accepted', token: { accountId: fixture.allowedAccount } }
        : { kind: 'invalid' },
  }),
}));
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    constructor(
      readonly service: string,
      readonly account: string,
    ) {}
    getPassword() {
      return fixture.passwordByAccount.get(this.account) ?? null;
    }
    setPassword(value: string) {
      fixture.passwordByAccount.set(this.account, value);
    }
    deleteCredential() {
      fixture.passwordByAccount.delete(this.account);
    }
  },
}));

import { createConnectionProfilesOwner } from '@/modules/proxy-gateway/connection-profiles/connection-profiles.owner';
import { detectClientConfigInstallation } from '@/modules/proxy-gateway/agent-tools/client-config-installation';
import {
  describeNativeWrite,
  recoverNativeConfig,
} from '@/modules/proxy-gateway/connection-profiles/connection-config-write';

afterEach(async () => {
  vi.unstubAllEnvs();
  fixture.issue.mockReset();
  fixture.passwordByAccount.clear();
  if (fixture.directory) {
    await rm(fixture.directory, { recursive: true, force: true });
    fixture.directory = '';
  }
});

it.skipIf(process.platform !== 'win32')(
  'reads the OpenClaw npm version without running its Windows shim',
  async () => {
    fixture.directory = await mkdtemp(join(tmpdir(), 'agm-openclaw-shim-'));
    const moduleDirectory = join(fixture.directory, 'node_modules', 'openclaw');
    await mkdir(moduleDirectory, { recursive: true });
    await writeFile(join(fixture.directory, 'openclaw.cmd'), '@exit /b 1\r\n');
    await writeFile(
      join(moduleDirectory, 'package.json'),
      '{"name":"openclaw","version":"2026.7.749"}',
    );
    vi.stubEnv('PATH', fixture.directory);
    expect(await detectClientConfigInstallation('openclaw')).toEqual({
      installed: true,
      version: '2026.7.749',
    });
  },
);

it.each([{ allow: undefined }, { allow: [] }, { allow: ['personal/*'] }])(
  'preserves OpenClaw allow policy $allow through setup and removal',
  async ({ allow }) => {
    fixture.directory = await mkdtemp(join(tmpdir(), 'agm-native-openclaw-'));
    const settings = join(fixture.directory, 'openclaw.json');
    vi.stubEnv('OPENCLAW_CONFIG_PATH', settings);
    const original = {
      agents: { defaults: { modelPolicy: { allow } } },
      models: { providers: {} },
    };
    await writeFile(settings, JSON.stringify(original));
    const owner = createConnectionProfilesOwner();
    const profile = await owner.save({
      name: 'Local gateway',
      client: 'openclaw',
      baseUrl: 'http://localhost:3080/agent/openclaw/v1',
      protocol: 'openai-completions',
      sdk: null,
      models: ['gemini-3-flash'],
      activateModel: null,
      version: 'v2',
      discoverModels: false,
      dshProfile: null,
      credentialSource: 'manager-default',
    });
    const apply = await owner.preview({ id: profile.id, action: 'apply' });
    await owner.mutate({ id: profile.id, action: 'apply', expectedSourceHash: apply.sourceHash });
    const configured = JSON.parse(await readFile(settings, 'utf8'));
    expect(configured.models.providers[`antigravity-manager-${profile.id}`].baseUrl).toBe(
      profile.baseUrl,
    );
    expect(configured.agents.defaults.modelPolicy.allow).toEqual(
      allow?.length ? [...allow, `antigravity-manager-${profile.id}/*`] : allow,
    );
    const remove = await owner.preview({ id: profile.id, action: 'remove' });
    await owner.mutate({ id: profile.id, action: 'remove', expectedSourceHash: remove.sourceHash });
    expect(JSON.parse(await readFile(settings, 'utf8')).agents.defaults.modelPolicy.allow).toEqual(
      allow,
    );
  },
);

it.each(['qwen-code', 'pi', 'gemini-cli'] as const)(
  'previews, applies and restores the native %s configuration',
  async (client) => {
    fixture.directory = await mkdtemp(join(tmpdir(), 'agm-native-agent-'));
    vi.stubEnv('QWEN_HOME', fixture.directory);
    vi.stubEnv('PI_CODING_AGENT_DIR', fixture.directory);
    vi.stubEnv('GEMINI_CLI_HOME', fixture.directory);
    const directory =
      client === 'gemini-cli' ? join(fixture.directory, '.gemini') : fixture.directory;
    await mkdir(directory, { recursive: true });
    const settings = join(directory, 'settings.json');
    const models = join(directory, 'models.json');
    const environment = join(directory, '.env');
    const original = {
      unrelated: { kept: true },
      defaultProvider: 'personal',
      defaultModel: 'existing-model',
      security: { auth: { selectedType: 'personal' } },
      model: { name: 'existing-model' },
    };
    const originalModels = { providers: { personal: { baseUrl: 'https://example.test/v1' } } };
    const originalEnvironment = 'OTHER_KEY="preserve this"\nGEMINI_API_KEY="test-existing-key"\n';
    await writeFile(settings, JSON.stringify(original));
    await writeFile(models, JSON.stringify(originalModels));
    await writeFile(environment, originalEnvironment);
    const owner = createConnectionProfilesOwner();
    const model = 'gemini-3.8-flash-high';
    const input: ConnectionProfileSaveInput = {
      name: 'Local gateway',
      client,
      baseUrl:
        client === 'gemini-cli'
          ? 'http://127.0.0.1:3080/v1'
          : `http://localhost:3080/agent/${client}/v1`,
      protocol: client === 'gemini-cli' ? 'gemini-native' : 'openai-completions',
      sdk: null,
      models: [model],
      activateModel: model,
      version: null,
      discoverModels: false,
      dshProfile: null,
      credentialSource: 'manager-default',
    };
    const saved = await owner.save(input);
    const provider = 'antigravity-manager-' + saved.id;
    if (client === 'gemini-cli') {
      await writeFile(settings, '{');
      await expect(owner.preview({ id: saved.id, action: 'apply' })).rejects.toMatchObject({
        code: 'invalid-config',
      });
      expect(await readFile(environment, 'utf8')).toBe(originalEnvironment);
      await writeFile(settings, JSON.stringify(original));
    }
    const apply = await owner.preview({ id: saved.id, action: 'apply' });
    expect(apply.additionalConfigPath).toBe(client === 'qwen-code' ? undefined : settings);
    await owner.mutate({ id: saved.id, action: 'apply', expectedSourceHash: apply.sourceHash });
    const configured = JSON.parse(await readFile(settings, 'utf8'));
    if (client === 'qwen-code') {
      expect(configured).toMatchObject({
        modelProviders: { openai: [{ id: model, baseUrl: input.baseUrl }] },
        security: { auth: { selectedType: 'openai' } },
      });
      const unrelatedRoute = { id: 'personal-model', baseUrl: 'https://example.test/v1' };
      configured.modelProviders.openai.push(unrelatedRoute);
      await writeFile(settings, JSON.stringify(configured));
    } else if (client === 'pi') {
      expect(configured).toMatchObject({ defaultProvider: provider, defaultModel: model });
      expect(JSON.parse(await readFile(models, 'utf8'))).toMatchObject({
        providers: {
          [provider]: {
            api: 'openai-completions',
            baseUrl: input.baseUrl,
            apiKey: 'test-manager-key',
            models: [{ id: model }],
          },
        },
      });
    } else {
      expect(configured).toMatchObject({
        security: { auth: { selectedType: 'gemini-api-key' } },
        model: { name: model },
      });
      expect(await readFile(environment, 'utf8')).toContain(
        'GOOGLE_GEMINI_BASE_URL="http://127.0.0.1:3080"',
      );
    }
    const remove = await owner.preview({ id: saved.id, action: 'remove' });
    await owner.mutate({ id: saved.id, action: 'remove', expectedSourceHash: remove.sourceHash });
    expect(JSON.parse(await readFile(settings, 'utf8'))).toMatchObject(original);
    if (client === 'qwen-code') {
      expect(JSON.parse(await readFile(settings, 'utf8'))).toMatchObject({
        modelProviders: { openai: [{ id: 'personal-model', baseUrl: 'https://example.test/v1' }] },
      });
    }
    expect(JSON.parse(await readFile(models, 'utf8'))).toEqual(originalModels);
    expect(await readFile(environment, 'utf8')).toBe(originalEnvironment);
    expect((await owner.list())[0]).toMatchObject({ applied: false });
  },
);

it('resumes a confirmed first config change and refuses a modified companion', async () => {
  fixture.directory = await mkdtemp(join(tmpdir(), 'agm-native-write-'));
  const first = { filename: join(fixture.directory, 'first'), source: 'A', updated: 'B' };
  const second = { filename: join(fixture.directory, 'second'), source: 'C', updated: 'D' };
  const start = describeNativeWrite(first);
  const following = { ...describeNativeWrite(second), afterSource: second.updated };
  await writeFile(first.filename, first.updated);
  await writeFile(second.filename, second.source);
  expect(await recoverNativeConfig(start, following)).toBe('after');
  expect(await readFile(second.filename, 'utf8')).toBe(second.updated);

  await writeFile(second.filename, 'external edit');
  await expect(recoverNativeConfig(start, following)).rejects.toMatchObject({ code: 'conflict' });
  expect(await readFile(second.filename, 'utf8')).toBe('external edit');
});

it('adds only owned Kimi Code entries and restores the original model selection on removal', async () => {
  fixture.directory = await mkdtemp(join(tmpdir(), 'agm-kimi-connection-'));
  vi.stubEnv('KIMI_CODE_HOME', fixture.directory);
  const file = join(fixture.directory, 'config.toml');
  await writeFile(
    file,
    'default_model = "personal"\n[providers.personal]\ntype = "openai"\napi_key = "native-key"\n' +
      '[models.personal]\nprovider = "personal"\nmodel = "personal-model"\nmax_context_size = 32000\n',
  );
  const original = parse(await readFile(file, 'utf8'));
  const owner = createConnectionProfilesOwner();
  const input: ConnectionProfileSaveInput = {
    name: 'Local gateway',
    client: 'kimi-code',
    baseUrl: 'http://127.0.0.1:3080/v1/',
    protocol: 'openai-completions',
    sdk: null,
    models: ['claude-sonnet-4-6', 'gemini-3.8-flash-high'],
    activateModel: null,
    version: null,
    discoverModels: false,
    dshProfile: null,
    credentialSource: 'manager-default',
  };
  let saved = await owner.save(input);
  const provider = 'antigravity-manager-' + saved.id;
  const apply = async (action: 'apply' | 'remove') => {
    const preview = await owner.preview({ id: saved.id, action });
    expect(preview.configPath).toBe(file);
    return owner.mutate({ id: saved.id, action, expectedSourceHash: preview.sourceHash });
  };
  await apply('apply');
  expect(parse(await readFile(file, 'utf8'))).toMatchObject({
    default_model: 'personal',
    providers: {
      personal: { api_key: 'native-key' },
      [provider]: {
        type: 'openai',
        base_url: 'http://127.0.0.1:3080/v1',
        api_key: 'test-manager-key',
      },
    },
    models: {
      [provider + '/claude-sonnet-4-6']: {
        provider,
        model: 'claude-sonnet-4-6',
        max_context_size: 200000,
      },
    },
  });

  saved = await owner.save({
    ...input,
    id: saved.id,
    expectedRevision: saved.revision,
    activateModel: 'gemini-3.8-flash-high',
    credentialSource: 'keep',
  });
  await apply('apply');
  expect(parse(await readFile(file, 'utf8')).default_model).toBe(
    provider + '/gemini-3.8-flash-high',
  );
  await apply('remove');
  expect(parse(await readFile(file, 'utf8'))).toEqual(original);

  const stale = await owner.preview({ id: saved.id, action: 'apply' });
  await writeFile(file, (await readFile(file, 'utf8')) + '\n# edited after preview\n');
  await expect(
    owner.mutate({ id: saved.id, action: 'apply', expectedSourceHash: stale.sourceHash }),
  ).rejects.toMatchObject({ code: 'conflict' });

  await apply('apply');
  const selected = await readFile(file, 'utf8');
  await writeFile(
    file,
    selected.replace(
      /^default_model = .*$/mu,
      'default_model = "' + provider + '/claude-sonnet-4-6"',
    ),
  );
  await expect(owner.preview({ id: saved.id, action: 'remove' })).rejects.toMatchObject({
    code: 'conflict',
  });
  await writeFile(file, selected.replace(/^default_model = .*$/mu, 'default_model = "manual"'));
  await apply('remove');
  expect(parse(await readFile(file, 'utf8'))).toEqual({ ...original, default_model: 'manual' });
});

it('previews, applies and restores a Grok Build Responses connection', async () => {
  fixture.directory = await mkdtemp(join(tmpdir(), 'agm-grok-build-'));
  vi.stubEnv('GROK_HOME', fixture.directory);
  vi.stubEnv('GROKBUILD_HOME', join(fixture.directory, 'other-home'));
  const file = join(fixture.directory, 'config.toml');
  const personal = {
    model: 'claude-sonnet-4-6',
    base_url: 'https://example.test/v1',
    api_key: 'test-existing-key',
  };
  const original = stringify({ models: { default: 'personal' }, model: { personal } });
  await writeFile(file, original);
  const owner = createConnectionProfilesOwner();
  const model = 'claude-sonnet-4-6';
  const saved = await owner.save({
    name: 'Local gateway',
    client: 'grok-build',
    baseUrl: 'http://localhost:8045/v1/',
    protocol: 'openai-responses',
    sdk: null,
    models: [model],
    activateModel: model,
    version: null,
    discoverModels: false,
    dshProfile: null,
    credentialSource: 'manager-default',
  });
  const alias = `antigravity-manager-${saved.id}-${model}`;
  const apply = await owner.preview({ id: saved.id, action: 'apply' });
  expect(apply).toMatchObject({ configPath: file, nativeMode: 'single-active', changed: true });
  expect(JSON.stringify(apply)).not.toContain('test-manager-key');
  expect(await readFile(file, 'utf8')).toBe(original);

  await owner.mutate({ id: saved.id, action: 'apply', expectedSourceHash: apply.sourceHash });
  const expected = {
    models: { default: alias },
    model: {
      personal,
      [alias]: {
        model,
        name: model,
        base_url: 'http://localhost:8045/v1',
        api_backend: 'responses',
        api_key: 'test-manager-key',
        context_window: 200000,
        image_input: true,
      },
    },
  };
  expect(parse(await readFile(file, 'utf8'))).toEqual(expected);
  expect(await owner.list()).toEqual([expect.objectContaining({ id: saved.id, applied: true })]);

  const staleRemoval = await owner.preview({ id: saved.id, action: 'remove' });
  const edited = `${await readFile(file, 'utf8')}\n[chat]\nshow_thoughts = true\n`;
  await writeFile(file, edited);
  await expect(
    owner.mutate({ id: saved.id, action: 'remove', expectedSourceHash: staleRemoval.sourceHash }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await readFile(file, 'utf8')).toBe(edited);

  const remove = await owner.preview({ id: saved.id, action: 'remove' });
  await owner.mutate({ id: saved.id, action: 'remove', expectedSourceHash: remove.sourceHash });
  expect(parse(await readFile(file, 'utf8'))).toEqual({
    ...parse(original),
    chat: { show_thoughts: true },
  });
  expect(await owner.list()).toEqual([expect.objectContaining({ id: saved.id, applied: false })]);
});

it.each(['droid', 'antigravity-cli'] as const)(
  'connects %s through the gateway and restores its native configuration',
  async (client) => {
    fixture.directory = await mkdtemp(join(tmpdir(), `agm-${client}-`));
    const directory =
      client === 'droid'
        ? join(fixture.directory, '.factory')
        : join(fixture.directory, '.gemini', 'antigravity-cli');
    await mkdir(directory, { recursive: true });
    const settings = join(directory, 'settings.json');
    const existing = {
      model: 'personal',
      customModels: [{ id: 'custom:personal', model: 'personal' }],
      ...(client === 'antigravity-cli' && {
        customModelsConfig: {
          customModels: { personal: { modelName: 'gemini-api://models/personal' } },
        },
      }),
    };
    await writeFile(settings, JSON.stringify(existing));
    const owner = createConnectionProfilesOwner({ homeDirectory: fixture.directory });
    const input: ConnectionProfileSaveInput = {
      name: 'Local gateway',
      client,
      baseUrl: 'http://localhost:8045',
      protocol: client === 'droid' ? 'openai-completions' : 'gemini-native',
      sdk: null,
      models: ['claude-sonnet-4-6', 'gemini-3-flash'],
      activateModel: client === 'droid' ? null : 'gemini-3-flash',
      version: null,
      discoverModels: false,
      dshProfile: null,
      credentialSource: 'manager-default',
    };
    if (client === 'antigravity-cli') {
      const approval = join(fixture.directory, 'antigravity-cli-account.json');
      await expect(owner.save(input)).rejects.toMatchObject({ code: 'account-lock-required' });
      await writeFile(
        approval,
        JSON.stringify({ accountId: '00000000-0000-4000-8000-000000000002' }),
      );
      await expect(owner.save(input)).rejects.toMatchObject({ code: 'account-lock-required' });
      expect(fixture.issue).not.toHaveBeenCalled();
      await writeFile(approval, JSON.stringify({ accountId: fixture.allowedAccount }));
      await expect(
        owner.save({ ...input, baseUrl: 'https://external.example' }),
      ).rejects.toMatchObject({ code: 'account-lock-required' });
      fixture.issue.mockResolvedValue({
        secret: fixture.scopedKey,
        token: { accountId: fixture.allowedAccount },
      });
    }
    const saved = await owner.save(input);
    if (client === 'antigravity-cli') {
      expect(fixture.issue).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ accountId: fixture.allowedAccount }),
      );
      const slot = `connection-profile-${saved.id}`;
      fixture.passwordByAccount.set(slot, 'test-manager-key');
      await expect(owner.preview({ id: saved.id, action: 'apply' })).rejects.toMatchObject({
        code: 'account-lock-required',
      });
      fixture.passwordByAccount.set(slot, fixture.scopedKey);
    }
    const apply = await owner.preview({ id: saved.id, action: 'apply' });
    expect(apply.configPath).toBe(
      client === 'droid' ? settings : join(directory, 'manager-gateway.cjs'),
    );
    expect(JSON.stringify(apply)).not.toContain('test-manager-key');
    expect(JSON.parse(await readFile(settings, 'utf8'))).toEqual(existing);
    await owner.mutate({ id: saved.id, action: 'apply', expectedSourceHash: apply.sourceHash });
    const connected = JSON.parse(await readFile(settings, 'utf8'));
    const launcher = join(directory, 'manager-gateway.cjs');
    if (client === 'droid') {
      expect(connected).toMatchObject({
        model: existing.model,
        customModels: [
          existing.customModels[0],
          { model: 'claude-sonnet-4-6', provider: 'anthropic', baseUrl: 'http://localhost:8045' },
          {
            model: 'gemini-3-flash',
            provider: 'generic-chat-completion-api',
            baseUrl: 'http://localhost:8045/v1',
          },
        ],
      });
      connected.customModels.push({ id: 'custom:later', model: 'later' });
      await writeFile(settings, JSON.stringify(connected));
    } else {
      const alias = `agm-${saved.id}-gemini-3-flash`;
      expect(connected).toMatchObject({
        model: 'personal',
        modelProvider: 'gemini',
        security: { auth: { selectedType: 'gemini-api-key' } },
        customModelsConfig: {
          customModels: {
            personal: { modelName: 'gemini-api://models/personal' },
            [alias]: {
              modelName: 'gemini-api://models/gemini-3-flash',
              toolFormatterType: 'TOOL_FORMATTER_TYPE_NONE',
            },
          },
        },
      });
      const spawn = vi.fn(() => new EventEmitter());
      runInNewContext(await readFile(launcher, 'utf8'), {
        __dirname: directory,
        require: () => ({ spawn }),
        process: { argv: ['node', launcher, '--help'], env: { GEMINI_API_KEY: 'personal-key' } },
      });
      expect(spawn).toHaveBeenCalledExactlyOnceWith(
        'agy',
        [
          '--settings',
          JSON.stringify({
            modelProvider: 'gemini',
            security: { auth: { selectedType: 'gemini-api-key' } },
            customModelsConfig: {
              customModels: {
                [alias]: {
                  modelName: 'gemini-api://models/gemini-3-flash',
                  label: 'Antigravity Manager: gemini-3-flash',
                  toolFormatterType: 'TOOL_FORMATTER_TYPE_NONE',
                },
              },
            },
          }),
          '--model',
          alias,
          '--help',
        ],
        {
          stdio: 'inherit',
          env: {
            GEMINI_API_KEY: fixture.scopedKey,
            GOOGLE_GEMINI_BASE_URL: 'http://localhost:8045',
          },
        },
      );
      spawn.mockClear();
      const launcherSource = await readFile(launcher, 'utf8');
      expect(() =>
        runInNewContext(launcherSource, {
          __dirname: directory,
          require: () => ({ spawn }),
          process: { argv: ['node', launcher, '--model=personal'], env: {} },
        }),
      ).toThrow('requires its managed model and settings');
      expect(spawn).not.toHaveBeenCalled();
    }

    const remove = await owner.preview({ id: saved.id, action: 'remove' });
    await owner.mutate({ id: saved.id, action: 'remove', expectedSourceHash: remove.sourceHash });
    expect(JSON.parse(await readFile(settings, 'utf8'))).toEqual(
      client === 'droid'
        ? {
            ...existing,
            customModels: [...existing.customModels, { id: 'custom:later', model: 'later' }],
          }
        : existing,
    );
    if (client === 'antigravity-cli') {
      expect(await readFile(launcher, 'utf8')).toBe('');
    }
  },
);
