import {
  account,
  credentialWrite,
  ownerState,
  expectTerminalDiagnostic,
  startOwner,
} from '../support/cloud-switch-owner-fixture';
import fs from 'node:fs/promises';
import path from 'node:path';
import { activeAcpAccountId } from '@/modules/cloud-account/services/acp-client';
import { hasOnlySharedAcp } from '@/modules/antigravity-runtime/reloadAcpPlugin';
import { OAuthClientRegistryService } from '@/modules/cloud-account/services/OAuthClientRegistryService';
import { mergeRefreshedToken } from '@/modules/cloud-account/services/cloud-account-refresh-state.service';
import { createRouterClient } from '@orpc/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudRouter } from '@/modules/cloud-account/ipc/router';
import { selectCloudAccountAdapter } from '@/modules/cloud-account/ipc/cloud-account-adapter';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import {
  listCloudAccountSwitchHistory,
  recordCloudAccountSwitchHistory,
} from '@/modules/cloud-account/persistence/cloud-account-switch-history';
import {
  CloudAccountRefreshBlockedError,
  CloudAccountRefreshService,
} from '@/modules/cloud-account/services/CloudAccountRefreshService';
import { switchCloudAccountCore } from '@/modules/cloud-account/services/cloud-account-switch.service';
import { accountOwnerEvents } from '@/modules/cloud-account/services/account-owner-events.service';
import {
  getSwitchGuardSnapshot,
  runWithSwitchGuard,
} from '@/modules/antigravity-runtime/switch/switchGuard';
import { logger } from '@/shared/logging/logger';
import * as runtimeStop from '@/modules/antigravity-runtime/stop';
import * as runtimeLaunch from '@/modules/antigravity-runtime/launchContext';
import * as classicHot from '@/modules/antigravity-runtime/classicHotSwitch';
import * as clientLaunch from '@/modules/antigravity-runtime/launch';
import * as versions from '@/modules/antigravity-runtime/utils/antigravityVersion';
import { SwitchTraceSchema } from '@/shared/observability/switchDiagnostic';
import { prepareClientAccountWrite } from '@/modules/antigravity-runtime/credentials/clientAccountWrite';
import { GoogleAPIService } from '@/modules/cloud-account/services/GoogleAPIService';
import { processError } from '@/modules/antigravity-runtime/processErrors';
import {
  confirmMacSharedLogin,
  hasMacSharedLogin,
  MacAccountVerificationRequired,
} from '@/modules/antigravity-runtime/credentials/macCliIdentity';

vi.mock('@/modules/antigravity-runtime/credentials/macCliIdentity', async (original) => ({
  ...(await original<typeof import('@/modules/antigravity-runtime/credentials/macCliIdentity')>()),
  hasMacSharedLogin: vi.fn(() => false),
  confirmMacSharedLogin: vi.fn(),
}));

vi.mock('@/modules/antigravity-runtime/reloadAcpPlugin', () => ({
  hasOnlySharedAcp: vi.fn(async () => false),
  reloadAcpPlugin: vi.fn(async () => true),
}));

vi.mock('@/modules/cloud-account/services/GoogleAPIService', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/modules/cloud-account/services/GoogleAPIService')>();
  class MockGoogleAPIService extends actual.GoogleAPIService {}
  MockGoogleAPIService.getGrantedScopes = vi.fn(
    async () => new Set(['https://www.googleapis.com/auth/aicode']),
  );
  return { ...actual, GoogleAPIService: MockGoogleAPIService };
});

beforeEach(() => {
  vi.mocked(GoogleAPIService.getGrantedScopes).mockResolvedValue(
    new Set(['https://www.googleapis.com/auth/aicode']),
  );
});

describe('core-owned cloud account switching', () => {
  it.each([
    ['missing grant', 'openid https://www.googleapis.com/auth/aicode.extra', false],
    ['granted', 'openid https://www.googleapis.com/auth/aicode', true],
  ] as const)(
    'checks the Windows Classic grant before switching (%s)',
    async (_, scope, allowed) => {
      const platform = process.platform;
      const original = account.token;
      try {
        Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
        account.token = { ...original, refresh_token: 'previous' };
        vi.spyOn(versions, 'getAntigravityVersion').mockResolvedValue({
          shortVersion: '2.41.1',
          bundleVersion: '2.41.1',
        });
        vi.spyOn(GoogleAPIService, 'getGrantedScopes').mockResolvedValue(
          new Set(scope?.split(' ').filter(Boolean) ?? ['https://www.googleapis.com/auth/aicode']),
        );
        vi.mocked(CloudAccountRefreshService.refreshAccessToken).mockResolvedValueOnce({
          access_token: 'fresh',
          refresh_token: 'rotated',
          expires_in: 3600,
          token_type: 'Bearer',
          scope,
        });
        vi.mocked(mergeRefreshedToken).mockReturnValueOnce({
          ...account.token,
          access_token: 'fresh',
          refresh_token: 'rotated',
        });
        vi.spyOn(classicHot, 'prepareClassicHotSwitch').mockResolvedValue(null);
        const stop = vi.spyOn(runtimeStop, 'stopFromContext').mockResolvedValue(undefined);
        vi.spyOn(clientLaunch, 'startFromContext').mockResolvedValue({ pid: 300 });
        const result = switchCloudAccountCore(account.id);
        if (allowed) {
          await expect(result).resolves.toBeUndefined();
          expect(credentialWrite).toHaveBeenCalledOnce();
          expect(CloudAccountRepo.finalizeSwitch).toHaveBeenCalledOnce();
        } else {
          await expect(result).rejects.toMatchObject({ switchCode: 'reauth-required' });
          expect(stop).not.toHaveBeenCalled();
          expect(prepareClientAccountWrite).not.toHaveBeenCalled();
          expect(credentialWrite).not.toHaveBeenCalled();
          expect(CloudAccountRepo.finalizeSwitch).not.toHaveBeenCalled();
        }
        expect(account.token.refresh_token).toBe(allowed ? 'rotated' : 'previous');
      } finally {
        account.token = original;
        Object.defineProperty(process, 'platform', { value: platform, configurable: true });
      }
    },
  );
  it('checks an existing Windows Classic access token when refresh is unavailable', async () => {
    const platform = process.platform;
    const original = account.token;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
      account.token = { ...original, refresh_token: '' };
      vi.spyOn(versions, 'getAntigravityVersion').mockResolvedValue({
        shortVersion: '2.41.1',
        bundleVersion: '2.41.1',
      });
      vi.spyOn(GoogleAPIService, 'getGrantedScopes').mockResolvedValue(new Set(['openid']));

      await expect(switchCloudAccountCore(account.id)).rejects.toMatchObject({
        switchCode: 'reauth-required',
      });
      expect(CloudAccountRefreshService.refreshAccessToken).not.toHaveBeenCalled();
      expect(credentialWrite).not.toHaveBeenCalled();
      expect(CloudAccountRepo.finalizeSwitch).not.toHaveBeenCalled();
    } finally {
      account.token = original;
      Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    }
  });
  it('reports Google verification before writing or finalizing the selected account', async () => {
    const platform = process.platform;
    vi.mocked(hasMacSharedLogin).mockReturnValueOnce(true);
    vi.mocked(confirmMacSharedLogin).mockRejectedValueOnce(new MacAccountVerificationRequired());
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
      await expect(
        switchCloudAccountCore(account.id, 'agy', { interactiveMacLogin: true }),
      ).rejects.toMatchObject({
        switchCode: 'account-verification-required',
      });
      expect(credentialWrite).not.toHaveBeenCalled();
      expect(CloudAccountRepo.finalizeSwitch).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    }
  });

  it('reports a shared ACP login across RPC without finalizing a switch', async () => {
    const owner = await startOwner();
    vi.mocked(hasOnlySharedAcp).mockResolvedValueOnce(true);
    vi.mocked(mergeRefreshedToken).mockReturnValueOnce(account.token);
    await expect(owner.switchCloudAccount(account.id, 'acp')).rejects.toMatchObject({
      data: { switchCode: 'acp-shared-login' },
    });
    expect(CloudAccountRepo.finalizeSwitch).not.toHaveBeenCalled();
    expect(credentialWrite).not.toHaveBeenCalled();
  });

  it('switches ACP over the standalone RPC without touching desktop launch or shared credentials', async () => {
    const owner = await startOwner();
    const home = await fs.mkdtemp(path.join(process.cwd(), '.tmp-agm-acp-owner-'));
    vi.stubEnv('GEMINI_HOME', home);
    try {
      account.token.refresh_token = 'fixture-acp';
      vi.mocked(mergeRefreshedToken).mockReturnValueOnce(account.token);
      vi.spyOn(OAuthClientRegistryService, 'selectAuthClient').mockReturnValue({
        key: 'fixture',
        label: 'fixture',
        is_builtin: false,
        client_id: 'fixture',
        client_secret: 'fixture',
      });
      await owner.switchCloudAccount(account.id, 'acp');
      expect(await activeAcpAccountId([account])).toBe(account.id);
      expect(runtimeLaunch.prepareLaunchContext).not.toHaveBeenCalled();
      expect(credentialWrite).not.toHaveBeenCalled();
      expect(CloudAccountRepo.finalizeSwitch).toHaveBeenCalledWith(
        account.id,
        'acp',
        expect.any(Function),
      );
      const status = await owner.accountSwitchStatus({ includeRecentSwitches: true });
      expect(status.recentSwitches).toMatchObject([{ target: 'acp', result: 'succeeded' }]);
    } finally {
      vi.unstubAllEnvs();
      await fs.rm(home, { recursive: true, force: true });
    }
  });
  it('returns only terminal metadata from the standalone switch status RPC', async () => {
    const owner = await startOwner();
    const successId = '11111111-1111-4111-8111-111111111112';
    const failureId = '11111111-1111-4111-8111-111111111113';
    await switchCloudAccountCore(account.id, 'agy', { diagnosticId: successId });
    vi.mocked(CloudAccountRepo.finalizeSwitch).mockImplementationOnce(() => {
      throw new Error('discard this private failure detail');
    });
    await expect(
      switchCloudAccountCore(account.id, 'agy', {
        diagnosticId: failureId,
        presentationReason: 'auto',
        trigger: 'quota-and-rate-limited',
      }),
    ).rejects.toMatchObject({ diagnostic: { diagnosticId: failureId, stage: 'account-finalize' } });

    const status = await owner.accountSwitchStatus({ includeRecentSwitches: true });
    expect(status.recentSwitches).toEqual([
      {
        id: failureId,
        accountId: account.id,
        target: 'agy',
        trigger: 'quota-and-rate-limited',
        timestamp: expect.any(Number),
        durationMs: expect.any(Number),
        result: 'failed',
        stage: 'account-finalize',
      },
      {
        id: successId,
        accountId: account.id,
        target: 'agy',
        trigger: 'manual',
        timestamp: expect.any(Number),
        durationMs: expect.any(Number),
        result: 'succeeded',
      },
    ]);
  });

  it('preserves the original switch outcome if history storage is unavailable', async () => {
    const storageFailure = new Error('discard this private storage failure detail');
    vi.mocked(recordCloudAccountSwitchHistory)
      .mockImplementationOnce(() => {
        throw storageFailure;
      })
      .mockImplementationOnce(() => {
        throw storageFailure;
      });
    await expect(switchCloudAccountCore(account.id, 'agy')).resolves.toBeUndefined();

    vi.mocked(CloudAccountRepo.getAccount).mockResolvedValueOnce(undefined);
    await expect(switchCloudAccountCore(account.id, 'agy')).rejects.toMatchObject({
      switchCode: 'account-not-found',
      diagnostic: { stage: 'account-load' },
    });
    expect(
      vi
        .mocked(logger.warn)
        .mock.calls.filter(
          ([message]) => message === 'Failed to record cloud account switch history',
        ),
    ).toEqual([
      ['Failed to record cloud account switch history'],
      ['Failed to record cloud account switch history'],
    ]);
  });

  it('keeps unconfirmed lookup input out of switch history', async () => {
    vi.mocked(CloudAccountRepo.getAccount).mockResolvedValueOnce(undefined);
    const diagnosticId = '11111111-1111-4111-8111-111111111115';
    await expect(
      switchCloudAccountCore('unconfirmed-token-like-input', 'agy', { diagnosticId }),
    ).rejects.toMatchObject({ switchCode: 'account-not-found' });
    expect(listCloudAccountSwitchHistory()).toEqual([
      {
        id: diagnosticId,
        accountId: null,
        target: 'agy',
        trigger: 'manual',
        timestamp: expect.any(Number),
        durationMs: expect.any(Number),
        result: 'failed',
        stage: 'account-load',
      },
    ]);
  });

  it('presents active status only after successful atomic finalization', async () => {
    vi.mocked(CloudAccountRepo.getAccount).mockResolvedValue({
      ...account,
      status: 'expired',
      status_reason: 'previous failure',
    });
    const onSuccess = vi.fn();
    await switchCloudAccountCore(account.id, 'agy', { onSuccess });
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith({
      ...account,
      status: 'active',
      status_reason: undefined,
    });
  });

  it('reports finalization failure after client write without publishing success or retrying', async () => {
    const failure = new Error('Synthetic switch finalization failure');
    vi.mocked(CloudAccountRepo.finalizeSwitch).mockImplementationOnce(() => {
      throw failure;
    });
    const cursor = accountOwnerEvents.read(undefined, 0);
    const onSuccess = vi.fn();
    await expect(switchCloudAccountCore(account.id, 'agy', { onSuccess })).rejects.toMatchObject({
      diagnostic: { stage: 'account-finalize', rollback: 'not-attempted' },
    });
    expect(credentialWrite).toHaveBeenCalledOnce();
    expect(CloudAccountRepo.finalizeSwitch).toHaveBeenCalledOnce();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(accountOwnerEvents.read(cursor.epoch, cursor.latest).events).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Cloud account switch stopped before completion',
      failure,
    );
  });

  it.each(['prepare', 'write'] as const)(
    'rejects account replacement during client %s without selecting it or publishing success',
    async (stage) => {
      const replacement = {
        ...account,
        email: 'replacement@example.com',
        token: { ...account.token, access_token: 'replacement-access' },
      };
      const change = () => vi.mocked(CloudAccountRepo.getAccount).mockResolvedValue(replacement);
      if (stage === 'prepare') {
        vi.mocked(prepareClientAccountWrite).mockImplementationOnce(async () => {
          change();
          return { storage: 'credential-store', write: credentialWrite };
        });
      } else {
        credentialWrite.mockImplementationOnce(async () => {
          change();
        });
      }
      const cursor = accountOwnerEvents.read(undefined, 0);
      await expect(switchCloudAccountCore(account.id, 'agy')).rejects.toMatchObject({
        switchCode: expect.any(String),
      });
      expect(CloudAccountRepo.setActive).not.toHaveBeenCalled();
      expect(CloudAccountRepo.finalizeSwitch).not.toHaveBeenCalled();
      expect(CloudAccountRepo.updateLastUsed).not.toHaveBeenCalled();
      expect(accountOwnerEvents.read(cursor.epoch, cursor.latest).events).toEqual([]);
      if (stage === 'prepare') {
        expect(credentialWrite).not.toHaveBeenCalled();
      } else {
        expect(credentialWrite).toHaveBeenCalledOnce();
      }
    },
  );

  it.each(['desktop-embedded', 'standalone-core'] as const)(
    'returns success and commits active state once after a hot failure recovers (%s)',
    async (mode) => {
      if (mode === 'standalone-core') {
        selectCloudAccountAdapter({ mode, client: await startOwner() });
      }
      vi.spyOn(classicHot, 'prepareClassicHotSwitch').mockResolvedValue({
        stopServices: async () => {},
        confirmReplacement: async () => {
          throw processError('probe-failed');
        },
      });
      const stop = vi.spyOn(runtimeStop, 'stopFromContext').mockResolvedValue(undefined);
      const start = vi.spyOn(clientLaunch, 'startFromContext').mockResolvedValue({ pid: 300 });
      await expect(
        createRouterClient(cloudRouter).switchCloudAccount({ accountId: account.id }),
      ).resolves.toBeUndefined();
      expect(stop).toHaveBeenCalledOnce();
      expect(start).toHaveBeenCalledOnce();
      expect(credentialWrite).toHaveBeenCalledTimes(3);
      expect(CloudAccountRepo.finalizeSwitch).toHaveBeenCalledExactlyOnceWith(
        account.id,
        undefined,
        expect.any(Function),
      );
      expect(ownerState).toEqual({
        activeId: account.id,
        activeAgyId: account.id,
        lastUsedId: account.id,
      });
      const records = vi.mocked(logger.info).mock.calls;
      const trace = SwitchTraceSchema.parse(
        records.find((call) => call[0] === 'Switch trace v1')?.[1],
      );
      const diagnostic = records.find((call) => call[0] === 'Operation diagnostic v1')?.[1];
      expect(trace.outcome).toBe('recovered-by-restart');
      expect(diagnostic).toMatchObject({
        diagnosticId: trace.diagnosticId,
        reporting: { state: 'not-reported', reason: 'disabled' },
      });
      expect(records.filter((call) => call[0] === 'Operation diagnostic v1')).toHaveLength(1);
    },
  );
  it.each(['desktop-embedded', 'standalone-core'] as const)(
    'reports client discovery failure before preparing target credentials (%s)',
    async (mode) => {
      if (mode === 'standalone-core') {
        const client = await startOwner();
        selectCloudAccountAdapter({ mode, client });
      }
      const prepare = vi
        .spyOn(runtimeLaunch, 'prepareLaunchContext')
        .mockRejectedValueOnce(processError('probe-failed'));
      try {
        await expect(
          createRouterClient(cloudRouter).switchCloudAccount({ accountId: account.id }),
        ).rejects.toMatchObject({
          message: 'Cloud account switch failed',
          data: { switchCode: 'switch-failed' },
        });
        expect(credentialWrite).not.toHaveBeenCalled();
        expect(CloudAccountRepo.updateToken).not.toHaveBeenCalled();
        expect(CloudAccountRepo.setActive).not.toHaveBeenCalled();
        expectTerminalDiagnostic({
          schemaVersion: 1,
          operation: 'cloud-account-switch',
          stage: 'client-selection',
          target: 'classic',
          reason: 'unavailable',
          nativeCode: 'ANTIGRAVITY_PROCESS_FAILED',
          process: { reason: 'probe-failed' },
          rollback: 'not-attempted',
          causes: [
            {
              reason: 'unavailable',
              nativeCode: 'ANTIGRAVITY_PROCESS_FAILED',
              process: { reason: 'probe-failed' },
            },
          ],
          reporting: { state: 'not-reported', reason: 'disabled' },
        });
      } finally {
        prepare.mockRestore();
      }
    },
  );
  it('records a rejected concurrent switch without loading the account', async () => {
    const release = Promise.withResolvers<void>();
    const active = runWithSwitchGuard('local-account-switch', () => release.promise);
    const diagnosticId = '11111111-1111-4111-8111-111111111114';
    try {
      await expect(
        switchCloudAccountCore(account.id, 'ide', { diagnosticId }),
      ).rejects.toMatchObject({
        switchCode: 'switch-failed',
        diagnostic: {
          diagnosticId,
          stage: 'management-transport',
          reason: 'locked',
          target: 'ide',
          reporting: { state: 'not-reported', reason: 'expected-outcome' },
        },
      });
      expect(CloudAccountRepo.getAccount).not.toHaveBeenCalled();
      expect(credentialWrite).not.toHaveBeenCalled();
      expect(getSwitchGuardSnapshot()).toEqual({ activeOwner: 'local-account-switch' });
      expect(listCloudAccountSwitchHistory()).toEqual([
        {
          id: diagnosticId,
          accountId: null,
          target: 'ide',
          trigger: 'manual',
          timestamp: expect.any(Number),
          durationMs: expect.any(Number),
          result: 'failed',
          stage: 'management-transport',
        },
      ]);
    } finally {
      release.resolve();
      await active;
    }
  });
  it.each(['desktop-embedded', 'standalone-core'] as const)(
    'reports a refused client close without writing credentials or selecting the account (%s)',
    async (mode) => {
      if (mode === 'standalone-core') {
        const client = await startOwner();
        selectCloudAccountAdapter({ mode, client });
      }
      const stop = vi
        .spyOn(runtimeStop, 'stopFromContext')
        .mockRejectedValueOnce(processError('exit-unconfirmed'));
      try {
        await expect(
          createRouterClient(cloudRouter).switchCloudAccount({ accountId: account.id }),
        ).rejects.toMatchObject({
          message: 'Cloud account switch failed',
          data: { switchCode: 'process-close-failed' },
        });
        expect(credentialWrite).not.toHaveBeenCalled();
        expect(CloudAccountRepo.setActive).not.toHaveBeenCalled();
        expect(CloudAccountRepo.updateLastUsed).not.toHaveBeenCalled();
        expectTerminalDiagnostic({
          schemaVersion: 1,
          operation: 'cloud-account-switch',
          stage: 'process-close',
          target: 'classic',
          storage: 'credential-store',
          reason: 'process-close-failed',
          nativeCode: 'ANTIGRAVITY_PROCESS_FAILED',
          process: { reason: 'exit-unconfirmed' },
          credentialWrite: 'not-attempted',
          rollback: 'not-attempted',
          causes: [
            {
              reason: 'timed-out',
              nativeCode: 'ANTIGRAVITY_PROCESS_FAILED',
              process: { reason: 'exit-unconfirmed' },
            },
          ],
          reporting: { state: 'not-reported', reason: 'disabled' },
        });
      } finally {
        stop.mockRestore();
      }
    },
  );
  it('does not turn a presentation failure into an account switch failure', async () => {
    const cursor = accountOwnerEvents.read(undefined, 0);
    await expect(
      switchCloudAccountCore(account.id, 'agy', {
        presentationReason: 'auto',
        onSuccess: () => {
          throw new Error('Tray unavailable');
        },
      }),
    ).resolves.toBeUndefined();
    expect(CloudAccountRepo.finalizeSwitch).toHaveBeenCalledExactlyOnceWith(
      account.id,
      'agy',
      expect.any(Function),
    );
    expect(accountOwnerEvents.read(cursor.epoch, cursor.latest).events).toEqual([
      {
        sequence: cursor.latest + 1,
        event: { kind: 'account-switched', accountId: account.id, target: 'agy', reason: 'auto' },
      },
    ]);
  });
  it('persists an Agy switch in the owner and reflects it through subsequent views', async () => {
    const client = await startOwner();
    selectCloudAccountAdapter({ mode: 'standalone-core', client });
    const previousStatus = await createRouterClient(cloudRouter).getSwitchStatus();
    const cursor = await client.readAccountOwnerEvents(undefined, 0);

    await expect(client.switchCloudAccount(account.id, 'agy')).resolves.toBeUndefined();
    const status = await createRouterClient(cloudRouter).getSwitchStatus();
    expect(status.metrics.cloud.switchSuccess).toBe(previousStatus.metrics.cloud.switchSuccess + 1);
    expect(status.provenance).toBe('account-owner-process');
    expect(status.guard).toEqual({ activeOwner: null });
    expect(CloudAccountRepo.finalizeSwitch).toHaveBeenCalledExactlyOnceWith(
      account.id,
      'agy',
      expect.any(Function),
    );
    expect(credentialWrite).toHaveBeenCalledExactlyOnceWith();
    expect(await client.accountViews()).toMatchObject([
      { id: account.id, is_active: true, is_active_agy: true },
    ]);
    const events = await client.readAccountOwnerEvents(cursor.epoch, cursor.latest);
    expect(events.events).toEqual([
      {
        sequence: cursor.latest + 1,
        event: { kind: 'account-switched', accountId: account.id, target: 'agy', reason: 'manual' },
      },
    ]);
    expect(JSON.stringify(events)).not.toMatch(
      /access_token|refresh_token|proxy_url|private-provider/,
    );
  });

  it('maps durable OAuth blocking to a value-free renderer reauth category', async () => {
    account.token.refresh_token = 'private-refresh-token';
    vi.mocked(CloudAccountRefreshService.refreshAccessToken).mockRejectedValueOnce(
      new CloudAccountRefreshBlockedError('private-provider-detail'),
    );
    const client = await startOwner();
    selectCloudAccountAdapter({ mode: 'standalone-core', client });

    try {
      await createRouterClient(cloudRouter).switchCloudAccount({ accountId: account.id });
      expect.fail('Blocked account should reject');
    } catch (error) {
      expect(error).toMatchObject({ data: { switchCode: 'reauth-required' } });
      expect(JSON.stringify(error)).not.toMatch(/private-provider-detail|private-refresh-token/);
    }
    expect(CloudAccountRepo.setActive).not.toHaveBeenCalled();
    expectTerminalDiagnostic({
      schemaVersion: 1,
      operation: 'cloud-account-switch',
      stage: 'token-refresh',
      target: 'classic',
      reason: 'reauth-required',
      rollback: 'not-attempted',
      causes: [{ reason: 'unknown' }],
      reporting: { state: 'not-reported', reason: 'disabled' },
    });
  });
  it('does not inject credentials when refresh races with account replacement', async () => {
    account.token.refresh_token = 'private-refresh-token';
    vi.mocked(CloudAccountRefreshService.refreshAccessToken).mockResolvedValueOnce({
      access_token: 'new-access',
      refresh_token: 'new-refresh',
      expires_in: 3600,
      token_type: 'Bearer',
    });
    vi.mocked(CloudAccountRepo.compareAndUpdateToken).mockResolvedValueOnce(false);
    await expect(switchCloudAccountCore(account.id)).rejects.toThrow();
    expect(CloudAccountRepo.compareAndUpdateToken).toHaveBeenCalledOnce();
    expect(credentialWrite).not.toHaveBeenCalled();
    expect(CloudAccountRepo.setActive).not.toHaveBeenCalled();
  });
  it('records a safe native write error code without changing the public error contract', async () => {
    credentialWrite.mockRejectedValueOnce(
      Object.assign(
        new Error('private-provider access_token=fixture-access /Users/alice/private'),
        { code: 'EACCES' },
      ),
    );
    const client = await startOwner();
    selectCloudAccountAdapter({ mode: 'standalone-core', client });
    await expect(
      createRouterClient(cloudRouter).switchCloudAccount({
        accountId: account.id,
        appTarget: 'agy',
      }),
    ).rejects.toMatchObject({
      message: 'Cloud account switch failed',
      data: { switchCode: 'target-write-failed' },
    });
    expectTerminalDiagnostic({
      schemaVersion: 1,
      operation: 'cloud-account-switch',
      stage: 'target-write',
      target: 'agy',
      storage: 'credential-store',
      reason: 'permission-denied',
      nativeCode: 'EACCES',
      rollback: 'not-attempted',
      causes: [{ reason: 'permission-denied', nativeCode: 'EACCES' }],
      reporting: { state: 'not-reported', reason: 'disabled' },
    });
    expect(CloudAccountRepo.setActive).not.toHaveBeenCalled();
  });
  it('reports a failed remote switch without exposing its raw diagnostic text', async () => {
    const client = await startOwner();
    selectCloudAccountAdapter({ mode: 'standalone-core', client });
    const before = await client.accountSwitchStatus();
    vi.mocked(credentialWrite).mockImplementationOnce(() => {
      throw new Error(
        'private-provider C:\\secret\\token.sqlite http://user:password@host process --credential',
      );
    });
    await expect(client.switchCloudAccount(account.id, 'agy')).rejects.toThrow();
    const status = await createRouterClient(cloudRouter).getSwitchStatus();
    expect(status.metrics.cloud.switchFailure).toBe(before.metrics.cloud.switchFailure + 1);
    expect(status.metrics.cloud.lastFailure).toEqual({
      reason: 'perform_switch_failed',
      message: 'Account switch failed.',
      occurredAt: expect.any(Number),
    });
    expect(JSON.stringify(status)).not.toMatch(
      /private-provider|token.sqlite|password|credential|private-access/,
    );
  });
  it('reads actual owner guard state while a remote switch is in flight', async () => {
    let release!: (value: typeof account) => void;
    vi.mocked(CloudAccountRepo.getAccount).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const client = await startOwner();
    const switching = client.switchCloudAccount(account.id, 'agy');
    await vi.waitFor(() =>
      expect(getSwitchGuardSnapshot().activeOwner).toBe('cloud-account-switch'),
    );
    expect((await client.accountSwitchStatus()).guard).toEqual({
      activeOwner: 'cloud-account-switch',
    });
    release(account);
    await switching;
  });
});
