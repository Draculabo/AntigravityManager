import { dialog } from 'electron';
import { WslTargetsSchema, WslAcpTargetSchema } from '@/modules/antigravity-runtime/wsl-targets';
import {
  readWslTargets,
  saveWslTargets,
  readWslAcpTarget,
  saveWslAcpTarget,
} from '@/modules/antigravity-runtime';
import { os } from '@orpc/server';
import { DesktopPreferencesSchema, DesktopPreferencesUpdateSchema } from '../service-config.schema';
import {
  createServiceConfigRouter,
  createAccountAlertPolicyRouter,
  configurationUnavailable,
} from '../service-config.router';
import { getConfigAdapter } from './config-adapter';
import { loadDesktopPreferences, saveDesktopPreferences } from './handlers';

export const configRouter = os.router({
  accountAlertPolicy: createAccountAlertPolicyRouter({
    read: () => getConfigAdapter().accountAlertPolicy.read(),
    update: (input) => getConfigAdapter().accountAlertPolicy.update(input),
  }),
  service: createServiceConfigRouter({
    read: () => getConfigAdapter().read(),
    update: (input) => getConfigAdapter().update(input),
    writeSecret: (input) => getConfigAdapter().writeSecret(input),
    revealSecret: (name) => getConfigAdapter().revealSecret(name),
    generateKey: () => getConfigAdapter().generateKey(),
  }),
  wsl: os.router({
    readAcp: os.output(WslAcpTargetSchema).handler(() => readWslAcpTarget()),
    saveAcp: os
      .input(WslAcpTargetSchema)
      .output(WslAcpTargetSchema)
      .handler(async ({ input }) => {
        const previous = readWslAcpTarget();
        if (input && input !== previous) {
          const choice = await dialog.showMessageBox({
            type: 'warning',
            buttons: ['Cancel', 'Use WSL for ACP'],
            defaultId: 0,
            cancelId: 0,
            message: 'Use this WSL user for independent ACP sign-ins?',
            detail:
              input +
              '\n\nFuture ACP switches will send reusable Google credentials to this Linux user. Clearing this setting stops future writes and leaves the last sign-in in WSL.',
          });
          if (choice.response !== 1) {
            return previous;
          }
        }
        return saveWslAcpTarget(input);
      }),
    read: os.output(WslTargetsSchema).handler(() => readWslTargets()),
    save: os
      .input(WslTargetsSchema)
      .output(WslTargetsSchema)
      .handler(async ({ input }) => {
        const previous = readWslTargets();
        const added = input.filter((entry) => !previous.includes(entry));
        if (added.length) {
          const choice = await dialog.showMessageBox({
            type: 'warning',
            buttons: ['Cancel', 'Allow sync'],
            defaultId: 0,
            cancelId: 0,
            message: 'Share future account sign-ins with these WSL users?',
            detail:
              added.join('\n') +
              '\n\nThese users will receive reusable sign-in credentials on account switches. Running clients may be stopped to reload the account.',
          });
          if (choice.response !== 1) {
            return previous;
          }
        }
        return saveWslTargets(input);
      }),
  }),
  desktop: os.router({
    load: os.output(DesktopPreferencesSchema).handler(async () => {
      try {
        return await loadDesktopPreferences();
      } catch {
        throw configurationUnavailable();
      }
    }),
    save: os
      .input(DesktopPreferencesUpdateSchema)
      .output(DesktopPreferencesSchema)
      .handler(async ({ input }) => {
        try {
          return await saveDesktopPreferences(input);
        } catch {
          throw configurationUnavailable();
        }
      }),
  }),
});
