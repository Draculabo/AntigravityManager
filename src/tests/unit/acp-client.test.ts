import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeAcpAccountId, switchAcpAccount } from '@/modules/cloud-account/services/acp-client';
import { CloudAccountSwitchInputSchema } from '@/modules/cloud-account/services/cloud-account-switch.schema';
import { AntigravityAppTargetSchema } from '@/shared/platform/antigravityAppTarget';

const reload = vi.hoisted(() => vi.fn(async (_directory: string) => true));
const shared = vi.hoisted(() => vi.fn(async () => false));
const wsl = vi.hoisted(() => ({
  readWslAcpTarget: vi.fn<() => string | null>(() => null),
  matchWslAcp: vi.fn(),
  switchWslAcp: vi.fn(),
}));
vi.mock('@/modules/antigravity-runtime', () => ({
  ...wsl,
  reloadAcpPlugin: reload,
  hasOnlySharedAcp: shared,
}));
vi.mock('@/shared/logging/logger', () => ({ logger: { warn: vi.fn() } }));

const keychain = vi.hoisted(() => ({
  read: vi.fn<() => string | null>(),
  probe: vi.fn<() => Promise<string | undefined>>(),
  write: vi.fn<(value: string) => void>(),
}));

vi.mock('@/shared/security/mac-keychain-query', () => ({
  denied: Symbol('denied'),
  queryMacKeychain: keychain.probe,
}));
vi.mock('@napi-rs/keyring', () => ({
  AsyncEntry: class {
    getPassword = keychain.probe;
  },
  Entry: class {
    getPassword = keychain.read;
    setPassword = keychain.write;
  },
}));

describe('ACP client isolation', () => {
  let home: string;
  let token: string;
  let settings: string;
  const client = { client_id: 'fixture', client_secret: 'fixture' };
  const account = { id: 'one', provider: 'google' as const, token: { refresh_token: 'first' } };
  beforeEach(() => {
    reload.mockClear();
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-switch-'));
    vi.stubEnv('GEMINI_HOME', home);
    const dir = path.join(home, 'antigravity-acp');
    fs.mkdirSync(dir);
    token = path.join(dir, 'acp_token.json');
    settings = path.join(dir, 'settings.json');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('does not redirect a pending WSL switch to Windows when the destination is cleared', async () => {
    const finalize = vi.fn();
    await expect(
      switchAcpAccount(account.token, client, finalize, undefined, 'Ubuntu:worker'),
    ).rejects.toThrow('destination changed');
    expect(finalize).not.toHaveBeenCalled();
    expect(fs.existsSync(token)).toBe(false);
  });
  it('routes reads and switches exclusively to the configured WSL profile', async () => {
    wsl.readWslAcpTarget
      .mockReturnValueOnce('Ubuntu:worker')
      .mockReturnValueOnce('Ubuntu:worker')
      .mockReturnValueOnce('Ubuntu:worker');
    wsl.matchWslAcp.mockResolvedValueOnce('one');
    const finalize = vi.fn();
    const data = { ...account.token, access_token: 'fixture', expiry_timestamp: 123 };
    fs.writeFileSync(token, 'unchanged');
    expect(await activeAcpAccountId([account])).toBe('one');
    expect(wsl.matchWslAcp).toHaveBeenCalledWith('Ubuntu:worker', [account]);
    wsl.switchWslAcp.mockRejectedValueOnce(new Error('offline'));
    await expect(switchAcpAccount(data, client, finalize)).rejects.toThrow('offline');
    expect(finalize).not.toHaveBeenCalled();
    wsl.switchWslAcp.mockImplementationOnce(async (_target, _data, commit) => {
      commit();
    });
    await switchAcpAccount(data, client, finalize, 'prior');
    expect(wsl.switchWslAcp).toHaveBeenLastCalledWith('Ubuntu:worker', data, finalize, 'prior');
    expect(finalize).toHaveBeenCalledTimes(1);
    expect(fs.readFileSync(token, 'utf8')).toBe('unchanged');
    expect(reload).not.toHaveBeenCalled();
  });
  it('does not identify or switch a stale standalone profile for a shared CLI session', async () => {
    const previous = JSON.stringify(account.token);
    fs.writeFileSync(token, previous);
    shared.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    expect(await activeAcpAccountId([account])).toBe('');
    const finalize = vi.fn();
    await expect(
      switchAcpAccount({ refresh_token: 'second' }, client, finalize),
    ).rejects.toMatchObject({
      switchCode: 'acp-shared-login',
    });
    expect(fs.readFileSync(token, 'utf8')).toBe(previous);
    expect(fs.existsSync(settings)).toBe(false);
    expect(finalize).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('leaves the profile untouched when runtime discovery fails', async () => {
    shared.mockRejectedValueOnce(new Error('unavailable'));
    const finalize = vi.fn();
    await expect(switchAcpAccount(account.token, client, finalize)).rejects.toThrow('unavailable');
    expect(fs.existsSync(token)).toBe(false);
    expect(fs.existsSync(settings)).toBe(false);
    expect(finalize).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('isolates passive Mac probes and rechecks the authoritative identity before writing', async () => {
    vi.spyOn(os, 'platform').mockReturnValue('darwin');
    vi.spyOn(os, 'homedir').mockReturnValue(home);
    vi.stubEnv('GEMINI_HOME', undefined);
    const dir = path.join(home, '.gemini', 'antigravity-acp');
    expect(await activeAcpAccountId([account])).toBe('');
    expect(keychain.probe).not.toHaveBeenCalled();
    fs.mkdirSync(dir, { recursive: true });
    const initial = JSON.stringify({ ...account.token, project_id: 'same-project' });
    keychain.probe.mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error('denied'));
    expect(
      await Promise.all([activeAcpAccountId([account]), activeAcpAccountId([account])]),
    ).toEqual(['one', 'one']);
    expect(keychain.probe).toHaveBeenCalledOnce();
    expect(await activeAcpAccountId([account])).toBe('one');
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 61000);
    await expect(activeAcpAccountId([account])).rejects.toThrow('denied');
    expect(keychain.probe).toHaveBeenCalledTimes(2);
    const finalize = vi.fn();
    keychain.read.mockReturnValueOnce(JSON.stringify({ refresh_token: 'different' }));
    await expect(switchAcpAccount(account.token, client, finalize, 'first')).rejects.toThrow(
      'profile changed',
    );
    expect(finalize).not.toHaveBeenCalled();
    expect(fs.readdirSync(dir)).toEqual([]);
    let value = initial;
    keychain.read.mockImplementation(() => value);
    keychain.write.mockImplementation((next) => {
      value = next;
    });
    await switchAcpAccount(account.token, client, finalize, 'first');
    expect(finalize).toHaveBeenCalledOnce();
    expect(JSON.parse(value).project_id).toBe('same-project');
    expect(await activeAcpAccountId([account])).toBe('one');
    expect(keychain.probe).toHaveBeenCalledTimes(2);
  });

  it('accepts ACP for cloud switches without widening desktop and snapshot commands', () => {
    expect(CloudAccountSwitchInputSchema.shape.appTarget.parse('acp')).toBe('acp');
    expect(AntigravityAppTargetSchema.safeParse('acp').success).toBe(false);
  });
  it('preserves unrelated settings and only inherits a project for the same identity', async () => {
    const classic = path.join(home, 'oauth_creds.json');
    fs.writeFileSync(classic, 'untouched');
    fs.writeFileSync(
      settings,
      JSON.stringify({ gcp: { region: 'global' }, auth: { other: true } }),
    );
    fs.writeFileSync(token, JSON.stringify({ ...account.token, project_id: 'previous' }));
    await switchAcpAccount(account.token, client, () => {});
    expect(JSON.parse(fs.readFileSync(token, 'utf8')).project_id).toBe('previous');
    expect(JSON.parse(fs.readFileSync(settings, 'utf8'))).toEqual({
      gcp: { region: 'global' },
      auth: { other: true, type: 'oauth-personal' },
    });
    expect(await activeAcpAccountId([account])).toBe('one');
    expect(await activeAcpAccountId([account, { ...account, id: 'other' }])).toBe('');
    await switchAcpAccount({ refresh_token: 'second' }, client, () => {});
    expect(JSON.parse(fs.readFileSync(token, 'utf8')).project_id).toBe('');
    expect(await activeAcpAccountId([account])).toBe('');
    expect(fs.readFileSync(classic, 'utf8')).toBe('untouched');
  });
  it('leaves a changed plugin session alone during automatic selection', async () => {
    const external = JSON.stringify({ refresh_token: 'another' });
    fs.writeFileSync(token, external);
    const finalize = vi.fn();
    await expect(switchAcpAccount(account.token, client, finalize, 'previous')).rejects.toThrow(
      'profile changed',
    );
    expect(finalize).not.toHaveBeenCalled();
    expect(fs.readFileSync(token, 'utf8')).toBe(external);
    expect(fs.existsSync(settings)).toBe(false);
  });
  it('reloads only after commit and keeps committed state on reload failure', async () => {
    const finalize = vi.fn();
    reload.mockRejectedValueOnce(new Error('fixture probe failed'));
    await switchAcpAccount(account.token, client, finalize);
    expect(finalize).toHaveBeenCalledBefore(reload);
    expect(reload).toHaveBeenCalledExactlyOnceWith(path.join(home, 'antigravity-acp'));
    expect(await activeAcpAccountId([account])).toBe(account.id);
    await switchAcpAccount(account.token, client, finalize);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('restores the previous files when finalization fails', async () => {
    fs.writeFileSync(settings, '{}');
    await expect(
      switchAcpAccount(account.token, client, () => {
        throw new Error('stale');
      }),
    ).rejects.toMatchObject({ rollback: 'succeeded' });
    expect(reload).not.toHaveBeenCalled();
    expect(fs.existsSync(token)).toBe(false);
    expect(fs.readFileSync(settings, 'utf8')).toBe('{}');
  });
  it('does not overwrite a concurrent plugin update during recovery', async () => {
    await expect(
      switchAcpAccount(account.token, client, () => {
        fs.writeFileSync(token, 'external');
        throw new Error('stale');
      }),
    ).rejects.toMatchObject({ rollback: 'failed' });
    expect(fs.readFileSync(token, 'utf8')).toBe('external');
  });
  it('rejects malformed settings before writing credentials', async () => {
    fs.writeFileSync(settings, '{');
    await expect(switchAcpAccount(account.token, client, () => {})).rejects.toThrow();
    expect(fs.existsSync(token)).toBe(false);
    expect(fs.readFileSync(settings, 'utf8')).toBe('{');
  });
});
