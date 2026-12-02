import type { MessageBoxOptions } from 'electron';
import type { ManagementClient } from '@/core/management/client';
import type { standaloneCoreConnection } from './standalone-core-connection';
import { getDesktopCoreRestartTexts } from './desktop-startup-text';

interface DesktopCoreStartupRecovery {
  ownerPid: number;
  language: string;
  connection: Pick<
    ReturnType<typeof standaloneCoreConnection>,
    'profile' | 'probeProfileOwner' | 'stopVerifiedCore'
  > & { management: Pick<ManagementClient, 'shutdownIdentity'> };
  showMessageBox(options: MessageBoxOptions): Promise<{ response: number }>;
  relaunch(): void;
}

export async function recoverDesktopStartupFromCoreConflict({
  ownerPid,
  language,
  connection,
  showMessageBox,
  relaunch,
}: DesktopCoreStartupRecovery): Promise<void> {
  const snapshot = Promise.allSettled([connection.management.shutdownIdentity()]);
  const texts = await getDesktopCoreRestartTexts(language);
  const { response } = await showMessageBox({
    type: 'warning',
    title: 'Antigravity Manager',
    message: texts.title,
    detail: texts.body,
    buttons: [texts.cancel, texts.restart],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (response !== 1) {
    return;
  }

  const owner = await connection.probeProfileOwner();
  if (owner) {
    const [handshake] = await snapshot;
    if (handshake.status === 'rejected') {
      throw handshake.reason;
    }
    const target = handshake.value;
    if (
      owner.kind !== 'core' ||
      owner.pid !== ownerPid ||
      target.pid !== ownerPid ||
      target.profile !== connection.profile
    ) {
      throw new Error('Core profile owner could not be verified');
    }
    await connection.stopVerifiedCore(target);
    if (await connection.probeProfileOwner()) {
      throw new Error('Application data is still owned after Core shutdown');
    }
  }
  relaunch();
}
