import type { ManualWarmupResult } from '@/modules/cloud-account/services/weekly-warmup-contract';
import { getCloudAccountSwitchStatus } from '../services/cloud-account-switch-status.service';
import type { SetCloudAccountRoutingInput } from '../services/cloud-account-routing.schema';
import { setCloudAccountRouting } from '../services/cloud-account-routing.service';
import type {
  CloudAccountSwitchStatus,
  CloudAccountSwitchStatusInput,
} from '../services/cloud-account-switch-status.schema';
import { localAccountImportCoordinator } from '../local-import/local-account-import-coordinator.service';
import type { LocalAccountImportOwner } from '../local-import/transport.router';
import type { CloudAccountCredentialImport } from '../services/cloud-account-credential-import.schema';
import { importCloudAccountRefreshToken } from '../services/cloud-account-credential-import.service';
import { cloudAccountMonitorControl } from '../services/cloud-account-monitor-control.service';
import type { CloudAutoSwitchScope } from '../services/cloud-account-monitor.schema';
import type {
  OrganizedCloudAccountView,
  UpdateCloudAccountOrganizationInput,
} from '../cloud-account-organization.schema';
import { updateCloudAccountOrganization } from '../persistence/cloud-account-organization';
import type { AutoSwitchModelConfig } from '../types';
import type { WeeklyWarmupConfig } from '../services/weekly-warmup-contract';
import {
  importCloudAccountFile,
  exportCloudAccountFile,
  getCloudAccountImportProgress,
} from '../services/cloud-account-file.service';
import type {
  ImportStrategy,
  CloudAccountImportSummary,
  CloudAccountImportProgress,
} from '../services/cloud-account-file.schema';
import type { CoreRpcClient } from '@/core/rpc/client';
import type { ManagementClient } from '@/core/management/client';
import { cloudAccountListService } from '@/modules/cloud-account/services/cloud-account-list.service';
import {
  clearAccountValidationOpened,
  markAccountValidationOpened,
} from '@/modules/cloud-account/services/account-validation-return.service';
import {
  projectCloudAccountView,
  type CloudAccountView,
} from '@/modules/cloud-account/services/cloud-account-view';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { deleteCloudAccount } from '../services/cloud-account-deletion.service';
import {
  getActiveOAuthClient,
  listOAuthClients,
  setActiveOAuthClient,
} from '@/modules/cloud-account/services/cloud-account-oauth-settings.service';
import type { OAuthClientDescriptor } from '@/modules/cloud-account/services/oauth-client-preference.schema';
import { syncIdeAccountView } from '@/modules/cloud-account/services/ide-account-sync.service';
import type {
  AntigravityAppTarget,
  CloudSwitchTarget,
} from '@/shared/platform/antigravityAppTarget';
import type { CloudAccountSecurityStatus } from '@/modules/cloud-account/services/cloud-account-security-status.schema';
import { resolveTrustedAccountValidationUrl } from '@/modules/cloud-account/services/account-validation-link.service';
import type { DeviceProfile, DeviceProfilesSnapshot } from '@/modules/identity-profile/types';
import {
  bindCloudIdentityProfile,
  bindCloudIdentityProfileWithPayload,
  deleteCloudIdentityProfileRevision,
  getCloudIdentityProfiles,
  previewGenerateCloudIdentityProfile,
  restoreCloudBaselineProfile,
  restoreCloudIdentityProfileRevision,
} from '@/modules/cloud-account/services/cloud-account-identity-profile.service';

import type { CloudAccountProjectIdOperations } from '../services/cloud-account-project-id.schema';
import { cloudAccountProjectId } from '../services/cloud-account-project-id.service';
import { logger } from '@/shared/logging/logger';
import type { PreparedDesktopOAuthOperations } from './prepared-desktop-oauth';

export interface CloudAccountAdapter extends CloudAccountProjectIdOperations {
  importCredential: CloudAccountCredentialImport;
  getSwitchStatus(input?: CloudAccountSwitchStatusInput): Promise<CloudAccountSwitchStatus>;
  localImport: LocalAccountImportOwner;
  getAutoSwitchEnabled(): Promise<boolean>;
  getAutoSwitchScope(): Promise<CloudAutoSwitchScope>;
  setAutoSwitchScope(scope: CloudAutoSwitchScope): Promise<void>;
  setAutoSwitchEnabled(enabled: boolean): Promise<void>;
  getAutoSwitchModelsConfig(): Promise<Record<string, AutoSwitchModelConfig>>;
  setAutoSwitchModelsConfig(config: Record<string, AutoSwitchModelConfig>): Promise<void>;
  forcePoll(): Promise<void>;
  getWeeklyWarmupConfig(): Promise<WeeklyWarmupConfig>;
  setWeeklyWarmupConfig(config: WeeklyWarmupConfig): Promise<void>;
  importFile(
    filePath: string,
    strategy: ImportStrategy,
    operationId?: string,
  ): Promise<CloudAccountImportSummary>;
  exportFile(
    filePath: string,
    stripTokens: boolean,
    accountIds?: string[],
  ): Promise<{ status: 'saved' }>;
  getImportProgress(operationId: string): Promise<CloudAccountImportProgress | null>;
  getOAuthSession(): Promise<PreparedDesktopOAuthOperations>;
  startLogin(oauthClientKey?: string): Promise<CloudAccountView>;
  submitLoginCode(code: string): Promise<void>;
  stopLogin(): Promise<void>;
  switchAccount(accountId: string, appTarget?: CloudSwitchTarget): Promise<void>;
  listViews(): Promise<OrganizedCloudAccountView[]>;
  updateOrganization?(input: UpdateCloudAccountOrganizationInput): Promise<void>;
  refreshQuota(accountId: string): Promise<CloudAccountView>;
  manualWarmup(accountId: string): Promise<ManualWarmupResult>;
  clearServiceDisabled(accountId: string): Promise<void>;
  syncFromIde(appTarget?: AntigravityAppTarget): Promise<CloudAccountView | null>;
  getSecurityStatus(): Promise<CloudAccountSecurityStatus>;
  openValidationLink(accountId: string, action?: 'open' | 'copy'): Promise<void>;
  setProxy(accountId: string, proxyUrl: string | null): Promise<void>;
  setRouting?(input: SetCloudAccountRoutingInput): Promise<void>;
  delete(accountId: string): Promise<void>;
  listOAuthClients(): Promise<OAuthClientDescriptor[]>;
  getActiveOAuthClient(): Promise<string>;
  setActiveOAuthClient(clientKey: string): Promise<void>;
  getIdentityProfiles(accountId: string): Promise<DeviceProfilesSnapshot>;
  previewIdentityProfile(): Promise<DeviceProfile>;
  bindIdentityProfile(accountId: string, mode: 'capture' | 'generate'): Promise<DeviceProfile>;
  bindIdentityProfileWithPayload(accountId: string, profile: DeviceProfile): Promise<DeviceProfile>;
  restoreIdentityProfileRevision(accountId: string, versionId: string): Promise<DeviceProfile>;
  restoreBaselineProfile(accountId: string): Promise<DeviceProfile>;
  deleteIdentityProfileRevision(accountId: string, versionId: string): Promise<void>;
}

type StandaloneCoreCloudAccountClient = Pick<
  CoreRpcClient,
  | 'accountSwitchStatus'
  | 'localImportPreview'
  | 'localImportConfirm'
  | 'localImportDiscard'
  | 'localImportStatus'
  | 'getAutoSwitchEnabled'
  | 'getAutoSwitchScope'
  | 'setAutoSwitchScope'
  | 'readAccountOwnerEvents'
  | 'setAutoSwitchEnabled'
  | 'getAutoSwitchModelsConfig'
  | 'setAutoSwitchModelsConfig'
  | 'forcePoll'
  | 'getWeeklyWarmupConfig'
  | 'setWeeklyWarmupConfig'
  | 'importAccountFile'
  | 'exportAccountFile'
  | 'getAccountFileImportProgress'
  | 'accountViews'
  | 'refreshAccountQuota'
  | 'manualWarmup'
  | 'clearServiceDisabled'
  | 'syncFromIde'
  | 'switchCloudAccount'
  | 'accountSecurityStatus'
  | 'resolveAccountValidationUrl'
  | 'setAccountProxy'
  | 'getAccountProjectId'
  | 'setAccountProjectId'
  | 'fetchAccountProjectId'
  | 'deleteCloudAccount'
  | 'listOAuthClients'
  | 'getActiveOAuthClient'
  | 'setActiveOAuthClient'
  | 'getIdentityProfiles'
  | 'previewIdentityProfile'
  | 'bindIdentityProfile'
  | 'bindIdentityProfileWithPayload'
  | 'restoreIdentityProfileRevision'
  | 'restoreBaselineProfile'
  | 'deleteIdentityProfileRevision'
> & {
  setAccountRouting?: CoreRpcClient['setAccountRouting'];
  updateAccountOrganization?: CoreRpcClient['updateAccountOrganization'];
  importCloudAccountCredential?: CoreRpcClient['importCloudAccountCredential'];
};

export type CloudAccountAdapterSelection =
  | { mode: 'desktop-embedded' }
  | {
      mode: 'standalone-core';
      client: StandaloneCoreCloudAccountClient;
      management?: Pick<
        ManagementClient,
        'startOAuth' | 'oauthStatus' | 'cancelOAuth' | 'completeOAuth'
      >;
    };

function createDesktopEmbeddedAdapter(): CloudAccountAdapter {
  const getLogin = async () => (await import('./desktop-oauth-login')).desktopOAuthLogin;
  return {
    importCredential: importCloudAccountRefreshToken,
    localImport: {
      preview: () => localAccountImportCoordinator.preview(),
      confirm: (id) => localAccountImportCoordinator.confirm(id),
      discard: (id) => localAccountImportCoordinator.discard(id),
      getPostImportStatus: (id) => localAccountImportCoordinator.getPostImportStatus(id),
    },
    getSwitchStatus: async (input) => getCloudAccountSwitchStatus(input),
    getAutoSwitchEnabled: async () => cloudAccountMonitorControl.getAutoSwitchEnabled(),
    getAutoSwitchScope: async () => cloudAccountMonitorControl.getAutoSwitchScope(),
    setAutoSwitchScope: cloudAccountMonitorControl.setAutoSwitchScope,
    setAutoSwitchEnabled: cloudAccountMonitorControl.setAutoSwitchEnabled,
    getAutoSwitchModelsConfig: async () => cloudAccountMonitorControl.getAutoSwitchModelsConfig(),
    setAutoSwitchModelsConfig: cloudAccountMonitorControl.setAutoSwitchModelsConfig,
    forcePoll: cloudAccountMonitorControl.forcePoll,
    getWeeklyWarmupConfig: async () => cloudAccountMonitorControl.getWeeklyWarmupConfig(),
    setWeeklyWarmupConfig: cloudAccountMonitorControl.setWeeklyWarmupConfig,
    importFile: importCloudAccountFile,
    exportFile: exportCloudAccountFile,
    getImportProgress: async (operationId) => getCloudAccountImportProgress(operationId),
    getOAuthSession: async () => (await getLogin()).prepared,
    startLogin: async (oauthClientKey) => (await getLogin()).start(oauthClientKey),
    submitLoginCode: async (code) => {
      (await getLogin()).submitCode(code);
    },
    stopLogin: async () => (await getLogin()).stop(),
    switchAccount: async (accountId, appTarget) => {
      const { switchCloudAccountForDesktop } = await import('./cloud-account-switch-desktop');
      await switchCloudAccountForDesktop(accountId, appTarget);
    },
    listViews: () => cloudAccountListService.listViews(),
    updateOrganization: async (input) => updateCloudAccountOrganization(input),
    refreshQuota: async (accountId) => {
      const { refreshAccountQuotaForDesktop } = await import('./quota-refresh-desktop');
      return projectCloudAccountView(await refreshAccountQuotaForDesktop(accountId));
    },
    manualWarmup: async (accountId) => {
      const { cloudAccountWeeklyWarmupRunner } =
        await import('../services/cloud-account-weekly-warmup-runner');
      return cloudAccountWeeklyWarmupRunner.runManual(accountId);
    },
    clearServiceDisabled: async (accountId) => {
      const { clearServiceDisabledManually } =
        await import('../services/CloudAccountHealthService');
      await clearServiceDisabledManually(accountId);
    },
    syncFromIde: (appTarget) => syncIdeAccountView(appTarget),
    getSecurityStatus: async () => ({ state: 'plaintext' }),
    openValidationLink: async (accountId, action) => {
      const url = await resolveTrustedAccountValidationUrl(accountId);
      const { openTrustedAccountValidationUrl } = await import('./account-validation-link-desktop');
      try {
        await openTrustedAccountValidationUrl(url, action);
        if (action !== 'copy') {
          markAccountValidationOpened(accountId);
        }
      } catch (error) {
        clearAccountValidationOpened(accountId);
        throw error;
      }
    },
    setProxy: async (accountId, proxyUrl) => CloudAccountRepo.setAccountProxy(accountId, proxyUrl),
    ...cloudAccountProjectId,
    setRouting: setCloudAccountRouting,
    delete: deleteCloudAccount,
    listOAuthClients: async () => listOAuthClients(),
    getActiveOAuthClient: async () => getActiveOAuthClient(),
    setActiveOAuthClient: async (clientKey) => setActiveOAuthClient(clientKey),
    getIdentityProfiles: getCloudIdentityProfiles,
    previewIdentityProfile: previewGenerateCloudIdentityProfile,
    bindIdentityProfile: bindCloudIdentityProfile,
    bindIdentityProfileWithPayload: bindCloudIdentityProfileWithPayload,
    restoreIdentityProfileRevision: restoreCloudIdentityProfileRevision,
    restoreBaselineProfile: restoreCloudBaselineProfile,
    deleteIdentityProfileRevision: deleteCloudIdentityProfileRevision,
  };
}

function createStandaloneCoreAdapter(
  client: StandaloneCoreCloudAccountClient,
  management?: Pick<
    ManagementClient,
    'startOAuth' | 'oauthStatus' | 'cancelOAuth' | 'completeOAuth'
  >,
): CloudAccountAdapter {
  let standaloneCoreLogin: Promise<
    import('./standalone-core-oauth-login').StandaloneCoreOAuthLogin
  > | null = null;
  const getStandaloneCoreLogin = () => {
    standaloneCoreLogin ??= import('./standalone-core-oauth-login').then(
      ({ createStandaloneCoreOAuthLogin }) => createStandaloneCoreOAuthLogin(client, management),
    );
    return standaloneCoreLogin;
  };
  return {
    importCredential: async (input) =>
      (await client.importCloudAccountCredential?.(input)) ?? {
        status: 'failed',
        reason: 'save-failed',
      },
    localImport: {
      preview: () => client.localImportPreview(),
      confirm: (sessionId) => client.localImportConfirm(sessionId),
      discard: (sessionId) => client.localImportDiscard(sessionId),
      getPostImportStatus: (taskId) => client.localImportStatus(taskId),
    },
    getSwitchStatus: (input) => client.accountSwitchStatus(input),
    getAutoSwitchEnabled: () => client.getAutoSwitchEnabled(),
    getAutoSwitchScope: () => client.getAutoSwitchScope(),
    setAutoSwitchScope: (scope) => client.setAutoSwitchScope(scope),
    setAutoSwitchEnabled: (enabled) => client.setAutoSwitchEnabled(enabled),
    getAutoSwitchModelsConfig: () => client.getAutoSwitchModelsConfig(),
    setAutoSwitchModelsConfig: (config) => client.setAutoSwitchModelsConfig(config),
    forcePoll: () => client.forcePoll(),
    getWeeklyWarmupConfig: () => client.getWeeklyWarmupConfig(),
    setWeeklyWarmupConfig: (config) => client.setWeeklyWarmupConfig(config),
    importFile: (filePath, strategy, operationId) =>
      client.importAccountFile(filePath, strategy, operationId),
    exportFile: (filePath, stripTokens, accountIds) =>
      client.exportAccountFile(filePath, stripTokens, accountIds),
    getImportProgress: (operationId) => client.getAccountFileImportProgress(operationId),
    getOAuthSession: async () => (await getStandaloneCoreLogin()).prepared,
    startLogin: async (oauthClientKey) => (await getStandaloneCoreLogin()).start(oauthClientKey),
    submitLoginCode: async (code) => (await getStandaloneCoreLogin()).submitCode(code),
    stopLogin: async () => {
      await (await standaloneCoreLogin)?.stop();
    },
    switchAccount: (accountId, appTarget) => client.switchCloudAccount(accountId, appTarget),
    listViews: () => client.accountViews(),
    updateOrganization: async (input) => {
      if (!client.updateAccountOrganization) {
        throw new Error('The account owner does not support account organization');
      }
      await client.updateAccountOrganization(input);
    },
    refreshQuota: async (accountId) => {
      const account = await client.refreshAccountQuota(accountId);
      import('@/modules/app-shell/ipc/tray/handler')
        .then(({ refreshTrayAccount }) => refreshTrayAccount())
        .catch(() => logger.warn('Failed to load tray presentation after quota refresh'));
      return account;
    },
    manualWarmup: (accountId) => client.manualWarmup(accountId),
    clearServiceDisabled: (accountId) => client.clearServiceDisabled(accountId),
    syncFromIde: (appTarget) => client.syncFromIde(appTarget),
    getSecurityStatus: () => client.accountSecurityStatus(),
    openValidationLink: async (accountId, action) => {
      const url = await client.resolveAccountValidationUrl(accountId);
      const { openTrustedAccountValidationUrl } = await import('./account-validation-link-desktop');
      try {
        await openTrustedAccountValidationUrl(url, action);
        if (action !== 'copy') {
          markAccountValidationOpened(accountId);
        }
      } catch (error) {
        clearAccountValidationOpened(accountId);
        throw error;
      }
    },
    setProxy: (accountId, proxyUrl) => client.setAccountProxy(accountId, proxyUrl),
    getAccountProjectId: (input) => client.getAccountProjectId(input),
    setAccountProjectId: (input) => client.setAccountProjectId(input),
    fetchAccountProjectId: (input) => client.fetchAccountProjectId(input),
    setRouting: async (input) => {
      if (!client.setAccountRouting) {
        throw new Error('Standalone core does not support account routing settings');
      }
      await client.setAccountRouting(input);
    },
    delete: (accountId) => client.deleteCloudAccount(accountId),
    listOAuthClients: () => client.listOAuthClients(),
    getActiveOAuthClient: () => client.getActiveOAuthClient(),
    setActiveOAuthClient: (clientKey) => client.setActiveOAuthClient(clientKey),
    getIdentityProfiles: (accountId) => client.getIdentityProfiles(accountId),
    previewIdentityProfile: () => client.previewIdentityProfile(),
    bindIdentityProfile: (accountId, mode) => client.bindIdentityProfile(accountId, mode),
    bindIdentityProfileWithPayload: (accountId, profile) =>
      client.bindIdentityProfileWithPayload(accountId, profile),
    restoreIdentityProfileRevision: (accountId, versionId) =>
      client.restoreIdentityProfileRevision(accountId, versionId),
    restoreBaselineProfile: (accountId) => client.restoreBaselineProfile(accountId),
    deleteIdentityProfileRevision: (accountId, versionId) =>
      client.deleteIdentityProfileRevision(accountId, versionId),
  };
}

let selectedAdapter: CloudAccountAdapter = createDesktopEmbeddedAdapter();

/** Main-process startup selects the account operation owner before accepting renderer RPC. */
export function selectCloudAccountAdapter(selection: CloudAccountAdapterSelection): void {
  stopAccountOwnerPresentation();
  ownerEventPump = null;
  ownerEventClient = selection.mode === 'standalone-core' ? selection.client : null;
  desktopEmbeddedOwner = selection.mode === 'desktop-embedded';
  selectedAdapter =
    selection.mode === 'desktop-embedded'
      ? createDesktopEmbeddedAdapter()
      : createStandaloneCoreAdapter(selection.client, selection.management);
}

export function getCloudAccountAdapter(): CloudAccountAdapter {
  return selectedAdapter;
}

let desktopEmbeddedOwner = true;
export function isDesktopEmbeddedCloudAccountOwner(): boolean {
  return desktopEmbeddedOwner;
}

let ownerEventPump: import('./account-owner-event-pump').AccountOwnerEventPump | null = null;
let ownerEventClient: StandaloneCoreCloudAccountClient | null = null;
let presentationGeneration = 0;

/** Desktop startup enables presentation after its window/tray services are ready. */
export async function startAccountOwnerPresentation(): Promise<void> {
  if (!ownerEventClient || ownerEventPump) {
    return;
  }
  const client = ownerEventClient;
  const generation = presentationGeneration;
  const { createAccountOwnerEventPump } = await import('./account-owner-event-pump');
  if (generation !== presentationGeneration || desktopEmbeddedOwner || ownerEventPump) {
    return;
  }
  ownerEventPump = createAccountOwnerEventPump(client);
  ownerEventPump.start();
}

export function stopAccountOwnerPresentation(): void {
  presentationGeneration++;
  ownerEventPump?.stop();
}

export async function drainAccountOwnerPresentation(): Promise<void> {
  await ownerEventPump?.drain();
}
