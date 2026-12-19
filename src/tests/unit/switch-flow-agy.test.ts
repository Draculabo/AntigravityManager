import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeSwitchFlow } from '@/modules/antigravity-runtime/switch/switchFlow';

const {
  applyDeviceProfile,
  closeAntigravity,
  isProcessRunning,
  recordSwitchFailure,
  recordSwitchSuccess,
  refreshAntigravityProcessCache,
  startAntigravity,
  syncTelemetryServiceMachineIdValue,
  waitForProcessExit,
} = vi.hoisted(() => ({
  applyDeviceProfile: vi.fn(),
  closeAntigravity: vi.fn(async () => undefined),
  isProcessRunning: vi.fn(async () => true),
  recordSwitchFailure: vi.fn(),
  recordSwitchSuccess: vi.fn(),
  refreshAntigravityProcessCache: vi.fn(async () => undefined),
  startAntigravity: vi.fn(async () => undefined),
  syncTelemetryServiceMachineIdValue: vi.fn(),
  waitForProcessExit: vi.fn(async () => undefined),
}));

vi.mock('@/modules/antigravity-runtime/launch', () => ({ startFromContext: startAntigravity }));
vi.mock('@/modules/antigravity-runtime/stop', () => ({ stopFromContext: closeAntigravity }));

vi.mock('@/shared/platform/paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/platform/paths')>();
  return {
    ...actual,
    refreshAntigravityProcessCache,
  };
});

vi.mock('@/modules/identity-profile/ipc/handler', () => ({
  applyDeviceProfile,
  syncTelemetryServiceMachineIdValue,
  ensureIdentityProfileStorage: vi.fn(),
}));

vi.mock('@/modules/antigravity-runtime/switch/switchMetrics', () => ({
  recordSwitchSuccess,
  recordSwitchFailure,
}));

const hostPlatform = process.platform;

function usePlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

describe('executeSwitchFlow for agy CLI', () => {
  afterEach(() => {
    usePlatform(hostPlatform);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    applyDeviceProfile.mockImplementation(() => undefined);
    isProcessRunning.mockImplementation(async () => true);
    syncTelemetryServiceMachineIdValue.mockImplementation(() => undefined);
  });

  it('only runs the switch operation without process or profile side effects', async () => {
    const performSwitch = vi.fn(async () => undefined);

    await executeSwitchFlow({
      scope: 'cloud',
      appTarget: 'agy' as never,
      targetProfile: null,
      applyFingerprint: true,
      useCredentialStore: true,
      processExitTimeoutMs: 10000,
      performSwitch,
    });

    expect(performSwitch).toHaveBeenCalledTimes(1);
    expect(refreshAntigravityProcessCache).not.toHaveBeenCalled();
    expect(closeAntigravity).not.toHaveBeenCalled();
    expect(waitForProcessExit).not.toHaveBeenCalled();
    expect(applyDeviceProfile).not.toHaveBeenCalled();
    expect(syncTelemetryServiceMachineIdValue).not.toHaveBeenCalled();
    expect(startAntigravity).not.toHaveBeenCalled();
    expect(recordSwitchSuccess).toHaveBeenCalledWith('cloud');
    expect(recordSwitchFailure).not.toHaveBeenCalled();
  });

  it('fails when device profile apply fails for credential-store-backed GUI targets', async () => {
    usePlatform('win32');
    const performSwitch = vi.fn(async () => undefined);
    const afterSwitchSuccess = vi.fn(async () => undefined);
    const targetProfile = {
      machineId: 'machine-id',
      macMachineId: 'mac-machine-id',
      devDeviceId: 'dev-device-id',
      sqmId: 'sqm-id',
    };
    const applyError = new Error('storage_write_failed:parse_failed');
    applyDeviceProfile.mockImplementationOnce(() => {
      throw applyError;
    });

    await expect(
      executeSwitchFlow({
        scope: 'cloud',
        appTarget: 'classic',
        targetProfile,
        applyFingerprint: true,
        useCredentialStore: true,
        processExitTimeoutMs: 10000,
        performSwitch,
        afterSwitchSuccess,
      }),
    ).rejects.toThrow(applyError);

    expect(applyDeviceProfile).toHaveBeenCalledWith(
      targetProfile,
      'classic',
      expect.objectContaining({ userDataDir: '/fixture/data' }),
    );
    expect(syncTelemetryServiceMachineIdValue).not.toHaveBeenCalled();
    expect(performSwitch).not.toHaveBeenCalled();
    expect(closeAntigravity).toHaveBeenCalledWith(
      expect.objectContaining({ target: 'classic' }),
      10000,
      expect.objectContaining({ forceAfterTimeout: true }),
    );
    expect(startAntigravity).not.toHaveBeenCalled();
    expect(afterSwitchSuccess).not.toHaveBeenCalled();
    expect(recordSwitchSuccess).not.toHaveBeenCalled();
    expect(recordSwitchFailure).toHaveBeenCalledWith(
      'cloud',
      'apply_device_profile_failed',
      applyError.message,
    );
  });

  it('fails before starting a credential-store-backed GUI target without an identity profile', async () => {
    usePlatform('win32');
    const performSwitch = vi.fn(async () => undefined);

    await expect(
      executeSwitchFlow({
        scope: 'cloud',
        appTarget: 'classic',
        targetProfile: null,
        applyFingerprint: true,
        useCredentialStore: true,
        processExitTimeoutMs: 10000,
        performSwitch,
      }),
    ).rejects.toThrow('Account has no bound identity profile');

    expect(performSwitch).not.toHaveBeenCalled();
    expect(applyDeviceProfile).not.toHaveBeenCalled();
    expect(closeAntigravity).not.toHaveBeenCalled();
    expect(startAntigravity).not.toHaveBeenCalled();
    expect(recordSwitchSuccess).not.toHaveBeenCalled();
    expect(recordSwitchFailure).toHaveBeenCalledWith(
      'cloud',
      'missing_bound_profile',
      'Account has no bound identity profile',
    );
  });

  it('applies the CLI device profile best-effort after credential-store switching', async () => {
    const performSwitch = vi.fn(async () => undefined);
    const afterSwitchSuccess = vi.fn(async () => undefined);
    const targetProfile = {
      machineId: 'machine-id',
      macMachineId: 'mac-machine-id',
      devDeviceId: 'dev-device-id',
      sqmId: 'sqm-id',
    };

    await executeSwitchFlow({
      scope: 'cloud',
      appTarget: 'agy',
      targetProfile,
      applyFingerprint: true,
      useCredentialStore: true,
      processExitTimeoutMs: 10000,
      performSwitch,
      afterSwitchSuccess,
    });

    expect(performSwitch).toHaveBeenCalledTimes(1);
    expect(applyDeviceProfile).toHaveBeenCalledWith(targetProfile, 'agy');
    expect(syncTelemetryServiceMachineIdValue).not.toHaveBeenCalled();
    expect(performSwitch.mock.invocationCallOrder[0]).toBeLessThan(
      applyDeviceProfile.mock.invocationCallOrder[0],
    );
    expect(applyDeviceProfile.mock.invocationCallOrder[0]).toBeLessThan(
      afterSwitchSuccess.mock.invocationCallOrder[0],
    );
    expect(refreshAntigravityProcessCache).not.toHaveBeenCalled();
    expect(closeAntigravity).not.toHaveBeenCalled();
    expect(waitForProcessExit).not.toHaveBeenCalled();
    expect(startAntigravity).not.toHaveBeenCalled();
    expect(recordSwitchSuccess).toHaveBeenCalledWith('cloud');
    expect(recordSwitchFailure).not.toHaveBeenCalled();
  });

  it.each(['classic', 'ide'] as const)(
    'uses the native Mac profile sequence for %s',
    async (appTarget) => {
      usePlatform('darwin');
      const performSwitch = vi.fn(async () => {});
      const targetProfile = {
        machineId: 'machine-id',
        macMachineId: 'mac-machine-id',
        devDeviceId: 'dev-device-id',
        sqmId: 'sqm-id',
      };
      if (appTarget === 'classic') {
        applyDeviceProfile.mockImplementationOnce(() => {
          throw new Error('storage unavailable');
        });
      }
      await executeSwitchFlow({
        scope: 'cloud',
        appTarget,
        targetProfile,
        applyFingerprint: true,
        useCredentialStore: appTarget === 'classic',
        processExitTimeoutMs: 10000,
        performSwitch,
      });
      expect(performSwitch).toHaveBeenCalledOnce();
      expect(applyDeviceProfile).toHaveBeenCalledOnce();
      if (appTarget === 'classic') {
        expect(performSwitch).toHaveBeenCalledBefore(applyDeviceProfile);
      } else {
        expect(applyDeviceProfile).toHaveBeenCalledBefore(performSwitch);
      }
      expect(syncTelemetryServiceMachineIdValue).not.toHaveBeenCalled();
      expect(startAntigravity).toHaveBeenCalledOnce();
      expect(recordSwitchSuccess).toHaveBeenCalledWith('cloud');
    },
  );

  it('syncs telemetry serviceMachineId after SQLite token switching', async () => {
    usePlatform('win32');
    const performSwitch = vi.fn(async () => undefined);
    const afterSwitchSuccess = vi.fn(async () => undefined);
    const targetProfile = {
      machineId: 'machine-id',
      macMachineId: 'mac-machine-id',
      devDeviceId: 'dev-device-id',
      sqmId: 'sqm-id',
    };

    await executeSwitchFlow({
      scope: 'cloud',
      appTarget: 'ide',
      targetProfile,
      applyFingerprint: true,
      useCredentialStore: false,
      processExitTimeoutMs: 10000,
      performSwitch,
      afterSwitchSuccess,
    });

    expect(applyDeviceProfile).toHaveBeenCalledWith(targetProfile, 'ide', {
      userDataDir: '/fixture/data',
    });
    expect(performSwitch).toHaveBeenCalledTimes(1);
    expect(syncTelemetryServiceMachineIdValue).toHaveBeenCalledWith(
      targetProfile.macMachineId,
      undefined,
      'ide',
      { userDataDir: '/fixture/data' },
    );
    expect(applyDeviceProfile.mock.invocationCallOrder[0]).toBeLessThan(
      performSwitch.mock.invocationCallOrder[0],
    );
    expect(performSwitch.mock.invocationCallOrder[0]).toBeLessThan(
      syncTelemetryServiceMachineIdValue.mock.invocationCallOrder[0],
    );
    expect(startAntigravity).toHaveBeenCalledWith(
      expect.objectContaining({ target: 'ide', pathOptions: { userDataDir: '/fixture/data' } }),
    );
    expect(syncTelemetryServiceMachineIdValue.mock.invocationCallOrder[0]).toBeLessThan(
      startAntigravity.mock.invocationCallOrder[0],
    );
    expect(startAntigravity.mock.invocationCallOrder[0]).toBeLessThan(
      afterSwitchSuccess.mock.invocationCallOrder[0],
    );
    expect(recordSwitchSuccess).toHaveBeenCalledWith('cloud');
    expect(recordSwitchFailure).not.toHaveBeenCalled();
  });
});

vi.mock('@/modules/antigravity-runtime/launchContext', async () => {
  const { switchContext } = await import('../support/runtime-switch-fixture');
  return {
    prepareLaunchContext: vi.fn(async (target: 'classic' | 'ide') => ({
      ...switchContext,
      target,
    })),
  };
});
