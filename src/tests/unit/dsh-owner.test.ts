import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDshOwner } from '@/modules/proxy-gateway/dsh-sync/dsh-owner.service';
import { withDshCredentialLock } from '@/modules/proxy-gateway/dsh-sync/dsh-credentials';

const plan = {
  profile: 'web',
  action: 'sync' as const,
  protocol: 'openai-completions' as const,
  baseUrl: 'http://127.0.0.1:8045/v1',
  credentialMode: 'existing-reference' as const,
  credentialRef: 'manager_key',
  models: ['gemini-3-flash'],
  activateModel: null,
};
let home: string | undefined;

afterEach(async () => {
  vi.unstubAllEnvs();
  if (home) {
    await rm(home, { recursive: true, force: true });
    home = undefined;
  }
});

async function fixture(useDefaultHome = false, profileName = 'web') {
  home = await mkdtemp(path.join(os.tmpdir(), 'dsh-owner-'));
  vi.stubEnv('DSH_HOME', useDefaultHome ? undefined : home);
  if (useDefaultHome) {
    vi.stubEnv(process.platform === 'win32' ? 'USERPROFILE' : 'HOME', home);
  }
  const profile = path.join(
    useDefaultHome ? path.join(home, '.dsh') : home,
    'profiles',
    profileName,
  );
  await mkdir(profile, { recursive: true });
  const patchPath = path.join(profile, 'cordis.patch.yml');
  const original = [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      personal:',
    '        protocol: openai-completions',
    '',
  ].join('\n');
  await writeFile(patchPath, original);
  return { patchPath, original, home, profile };
}

describe('DSH owner lifecycle', () => {
  it.each(['desktop', 'web', 'headless'])(
    'uses the inherited native credentials store for the packaged %s profile',
    async (profileName) => {
      const paths = await fixture(false, profileName);
      await writeFile(
        path.join(paths.profile, 'package.json'),
        JSON.stringify({
          name: `dsh-profile-${profileName}`,
          private: true,
          dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
        }),
      );
      const credentials = path.join(paths.home, '.credentials.yaml');
      await writeFile(credentials, 'version: 1\nrefs:\n  PERSONAL_REF: personal-value\n', {
        mode: 0o600,
      });
      const owner = createDshOwner({ providerId: 'antigravity-manager', key: 'fixture-key' });
      const input = { ...plan, profile: profileName, credentialMode: 'manager-key' as const };
      const preview = await owner.preview(input);
      expect(preview.credentialAction).toBe('store');
      await owner.sync({ ...input, expectedSourceHash: preview.sourceHash });
      expect(await readFile(credentials, 'utf8')).toContain('fixture-key');
      expect(await readFile(credentials, 'utf8')).toContain('PERSONAL_REF: personal-value');
      const remove = await owner.preview({ profile: profileName, action: 'remove' });
      await owner.remove({ profile: profileName, expectedSourceHash: remove.sourceHash });
      const restored = await readFile(credentials, 'utf8');
      expect(restored).toContain('PERSONAL_REF: personal-value');
      expect(restored).not.toContain('fixture-key');
    },
  );

  it('rejects a nested override of the inherited credential path', async () => {
    const paths = await fixture();
    await writeFile(
      path.join(paths.profile, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-web',
        private: true,
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
      }),
    );
    await writeFile(
      path.join(paths.home, 'cordis.patch.yml'),
      [
        '- insert:',
        '    - id: credentials',
        '      name: "@deepseek-ai/dsh-credentials-local"',
        '      config:',
        '        path: other.yaml',
        '',
      ].join('\n'),
    );
    const owner = createDshOwner({ providerId: 'antigravity-manager', key: 'fixture-key' });
    await expect(owner.preview({ ...plan, credentialMode: 'manager-key' })).rejects.toMatchObject({
      code: 'invalid-config',
    });
  });

  it('requires a new preview when the inherited credential configuration changes', async () => {
    const paths = await fixture();
    const manifestPath = path.join(paths.profile, 'package.json');
    const manifest = {
      name: 'dsh-profile-web',
      private: true,
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
    };
    await writeFile(manifestPath, JSON.stringify(manifest));
    const owner = createDshOwner({ providerId: 'antigravity-manager', key: 'fixture-key' });
    const input = { ...plan, credentialMode: 'manager-key' as const };
    const preview = await owner.preview(input);
    await writeFile(manifestPath, JSON.stringify({ ...manifest, description: 'changed' }));
    await expect(
      owner.sync({ ...input, expectedSourceHash: preview.sourceHash }),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(readFile(path.join(paths.home, '.credentials.yaml'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('finds and configures the default web profile without DSH_HOME', async () => {
    const { patchPath } = await fixture(true);
    const owner = createDshOwner();
    expect(await owner.status({ profile: 'web' })).toMatchObject({ patchPath, exists: true });
    const preview = await owner.preview(plan);
    await expect(
      owner.sync({ ...plan, expectedSourceHash: preview.sourceHash }),
    ).resolves.toMatchObject({
      patchPath,
      changed: true,
    });
  });

  it.each([false, true])(
    'releases the credential lock after a work failure (async: %s)',
    async (asyncFailure) => {
      const { patchPath } = await fixture();
      const failure = new Error('Synthetic credential operation failure');
      await expect(
        withDshCredentialLock(patchPath, () => {
          if (asyncFailure) {
            return Promise.reject(failure);
          }
          throw failure;
        }),
      ).rejects.toBe(failure);
      await expect(readFile(`${patchPath}.lock`)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(withDshCredentialLock(patchPath, async () => 'retried')).resolves.toBe(
        'retried',
      );
    },
  );

  it('retains work and cleanup failures when releasing the credential lock fails', async () => {
    const { patchPath } = await fixture();
    const failure = new Error('Synthetic credential operation failure');
    await expect(
      withDshCredentialLock(patchPath, async () => {
        await unlink(`${patchPath}.lock`);
        throw failure;
      }),
    ).rejects.toMatchObject({
      code: 'receipt-failed',
      cause: expect.objectContaining({
        errors: [failure, expect.objectContaining({ code: 'ENOENT' })],
      }),
    });
  });

  it('serializes preview and sync, returns a source hash, and detects stale writes', async () => {
    const owner = createDshOwner();
    const { patchPath, original } = await fixture();
    const preview = await owner.preview(plan);
    const result = await owner.sync({ ...plan, expectedSourceHash: preview.sourceHash });
    expect(result.changed).toBe(true);
    expect(result.patchPath).toBe(patchPath);
    expect(await readFile(`${patchPath}.antigravity-manager.bak`, 'utf8')).toBe(original);

    await expect(owner.sync({ ...plan, expectedSourceHash: preview.sourceHash })).rejects.toThrow(
      'conflict',
    );
    owner.closeAdmission();
    await owner.drain();
    await expect(owner.status({ profile: plan.profile })).rejects.toThrow('unavailable');
  });
});
