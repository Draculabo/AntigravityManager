import { describe, expect, it, vi } from 'vitest';
import { ManagementProtocolError, type ManagementClient } from '@/core/management/client';
import { CORE_OWNER_COMPATIBILITY, type CoreHandshake } from '@/core/management/handshake';
import type { ProfileOwner } from '@/core/ownership/profile-lease';
import { recoverDesktopStartupFromCoreConflict } from '@/modules/app-shell/services/desktop-core-startup-recovery';

type ShutdownIdentity = Awaited<ReturnType<ManagementClient['shutdownIdentity']>>;

const owner: ProfileOwner = { version: 1, kind: 'core', pid: 123 };
const handshake: CoreHandshake = {
  version: 1,
  compatibility: CORE_OWNER_COMPATIBILITY,
  kind: 'core',
  pid: owner.pid,
  epoch: '11111111-1111-4111-8111-111111111111',
  profile: 'a'.repeat(64),
  ready: true,
};

function fixture() {
  const connection = {
    profile: handshake.profile,
    management: {
      shutdownIdentity: vi.fn<() => Promise<ShutdownIdentity>>().mockResolvedValue(handshake),
    },
    probeProfileOwner: vi.fn<() => Promise<ProfileOwner | null>>().mockResolvedValue(owner),
    stopVerifiedCore: vi
      .fn<(target: ShutdownIdentity) => Promise<void>>()
      .mockResolvedValue(undefined),
  };
  return {
    connection,
    language: 'zh-CN',
    ownerPid: owner.pid,
    showMessageBox: vi.fn().mockResolvedValue({ response: 1 }),
    relaunch: vi.fn(),
  };
}

describe('desktop startup recovery when Core owns the profile', () => {
  it('defaults to Cancel and leaves Core running when the confirmation is dismissed', async () => {
    const recovery = fixture();
    recovery.showMessageBox.mockResolvedValue({ response: 0 });
    recovery.connection.management.shutdownIdentity.mockRejectedValue(
      new ManagementProtocolError('Incompatible Core'),
    );

    await recoverDesktopStartupFromCoreConflict(recovery);

    expect(recovery.showMessageBox).toHaveBeenCalledExactlyOnceWith({
      type: 'warning',
      title: 'Antigravity Manager',
      message: 'Antigravity Manager Core 正在 CLI 后台运行',
      detail: '是否停止 CLI 服务并尝试重新启动 Antigravity Manager？停止 Core 会中断其代理服务。',
      buttons: ['取消', '重新启动'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    expect(recovery.connection.stopVerifiedCore).not.toHaveBeenCalled();
    expect(recovery.relaunch).not.toHaveBeenCalled();
  });

  it('passes the confirmed Core identity and only relaunches after shutdown releases the profile', async () => {
    const recovery = fixture();
    const stopping = Promise.withResolvers<void>();
    const profileReleased = Promise.withResolvers<void>();
    recovery.connection.stopVerifiedCore.mockImplementation(async () => {
      stopping.resolve();
      await profileReleased.promise;
      recovery.connection.probeProfileOwner.mockResolvedValue(null);
    });
    recovery.showMessageBox.mockImplementation(async () => {
      recovery.connection.management.shutdownIdentity.mockResolvedValue({
        ...handshake,
        epoch: '22222222-2222-4222-8222-222222222222',
      });
      return { response: 1 };
    });

    const result = recoverDesktopStartupFromCoreConflict(recovery);
    await stopping.promise;
    try {
      expect(recovery.relaunch).not.toHaveBeenCalled();
    } finally {
      profileReleased.resolve();
      await result;
    }
    expect(recovery.connection.stopVerifiedCore).toHaveBeenCalledExactlyOnceWith(handshake);
    expect(recovery.relaunch).toHaveBeenCalledOnce();
  });

  it('relaunches without issuing shutdown if Core already released the profile', async () => {
    const recovery = fixture();
    recovery.connection.probeProfileOwner.mockResolvedValue(null);

    await recoverDesktopStartupFromCoreConflict(recovery);

    expect(recovery.connection.stopVerifiedCore).not.toHaveBeenCalled();
    expect(recovery.relaunch).toHaveBeenCalledOnce();
  });

  it('requests graceful shutdown for the verified Core even while it is starting', async () => {
    const recovery = fixture();
    const starting = { ...handshake, ready: false };
    recovery.connection.management.shutdownIdentity.mockResolvedValue(starting);
    recovery.connection.probeProfileOwner.mockResolvedValueOnce(owner).mockResolvedValueOnce(null);

    await recoverDesktopStartupFromCoreConflict(recovery);

    expect(recovery.connection.stopVerifiedCore).toHaveBeenCalledExactlyOnceWith(starting);
    expect(recovery.relaunch).toHaveBeenCalledOnce();
  });

  it.each([
    { ...owner, pid: 456 },
    { ...owner, kind: 'desktop' },
  ] satisfies ProfileOwner[])(
    'does not shut down the replacement owner $kind $pid',
    async (replacement) => {
      const recovery = fixture();
      recovery.connection.probeProfileOwner.mockResolvedValue(replacement);

      await expect(recoverDesktopStartupFromCoreConflict(recovery)).rejects.toThrow(
        'Core profile owner could not be verified',
      );
      expect(recovery.connection.stopVerifiedCore).not.toHaveBeenCalled();
      expect(recovery.relaunch).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ...handshake, pid: 456 },
    { ...handshake, profile: 'b'.repeat(64) },
  ])('does not shut down an unverified Core handshake', async (unverifiedHandshake) => {
    const recovery = fixture();
    recovery.connection.management.shutdownIdentity.mockResolvedValue(unverifiedHandshake);

    await expect(recoverDesktopStartupFromCoreConflict(recovery)).rejects.toThrow(
      'Core profile owner could not be verified',
    );
    expect(recovery.connection.stopVerifiedCore).not.toHaveBeenCalled();
    expect(recovery.relaunch).not.toHaveBeenCalled();
  });

  it('does not shut down Core when its startup identity protocol is incompatible', async () => {
    const recovery = fixture();
    const error = new ManagementProtocolError('Incompatible Core');
    recovery.connection.management.shutdownIdentity.mockRejectedValue(error);

    await expect(recoverDesktopStartupFromCoreConflict(recovery)).rejects.toBe(error);
    expect(recovery.connection.stopVerifiedCore).not.toHaveBeenCalled();
    expect(recovery.relaunch).not.toHaveBeenCalled();
  });

  it('does not relaunch when graceful shutdown fails', async () => {
    const recovery = fixture();
    const error = new Error('Core profile drain timed out');
    recovery.connection.stopVerifiedCore.mockRejectedValue(error);

    await expect(recoverDesktopStartupFromCoreConflict(recovery)).rejects.toBe(error);
    expect(recovery.relaunch).not.toHaveBeenCalled();
  });

  it('does not relaunch if another runtime claims the profile during shutdown', async () => {
    const recovery = fixture();
    recovery.connection.probeProfileOwner
      .mockResolvedValueOnce(owner)
      .mockResolvedValue({ ...owner, kind: 'desktop', pid: 456 });

    await expect(recoverDesktopStartupFromCoreConflict(recovery)).rejects.toThrow(
      'Application data is still owned after Core shutdown',
    );
    expect(recovery.connection.stopVerifiedCore).toHaveBeenCalledExactlyOnceWith(handshake);
    expect(recovery.relaunch).not.toHaveBeenCalled();
  });
});
