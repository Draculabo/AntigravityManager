import { ManualWarmupResultSchema } from '@/modules/cloud-account/services/weekly-warmup-contract';
import type { CoreRpcOperations, CoreRpcWorkLifecycle } from './operations';
import {
  GatewayRememberChoiceSchema,
  GatewayManualStartResultSchema,
  GatewayManualStopResultSchema,
  GatewayChoicePersistenceSchema,
} from '@/modules/proxy-gateway/services/gateway-management.schema';
import { gatewayLifecycleService } from '@/modules/proxy-gateway/services/gateway-lifecycle.service';
import { createPlaygroundRouter } from '@/modules/proxy-gateway/playground/playground.router';
import { playgroundService } from '@/modules/proxy-gateway/playground/playground.service';
import { createDiagnosticLogCoreRouter } from '@/modules/app-shell/diagnostic-logs/core-router';
import { readDiagnosticLogs } from '@/modules/app-shell/diagnostic-logs/read-logs';
import {
  errorReportingService,
  createErrorReportingRouter,
} from '@/modules/config/error-reporting.service';
import { ipcCaptureOwner } from '@/modules/proxy-gateway/audit/ipc-capture-owner';
import { createIpcCaptureRouter } from '@/modules/proxy-gateway/audit/ipc-capture.router';
import { auditCurlOwner } from '@/modules/proxy-gateway/traffic-monitor/audit-curl-owner.service';
import { createAuditCurlOwnerRouter } from '@/modules/proxy-gateway/traffic-monitor/audit-curl-owner.router';
import { thoughtOwner } from '@/modules/proxy-gateway/thought-store/thought-owner.service';
import { createThoughtOwnerRouter } from '@/modules/proxy-gateway/thought-store/thought-owner.router';
import { auditOwner } from '@/modules/proxy-gateway/audit/audit-owner.service';
import { createAuditOwnerRouter } from '@/modules/proxy-gateway/audit/audit-owner.router';
import { auditFileOwner } from '@/modules/proxy-gateway/audit/audit-file-owner.service';
import { createAuditFileRouter } from '@/modules/proxy-gateway/audit/audit-file-owner.router';
import { openCodeOwner } from '@/modules/proxy-gateway/opencode-sync/opencode-owner.service';
import { gatewayUserTokenOwner } from '@/modules/proxy-gateway/user-tokens/gateway-user-token-owner.service';
import { createGatewayUserTokenRouter } from '@/modules/proxy-gateway/user-tokens/gateway-user-token-owner.router';
import { agentToolsOwner } from '@/modules/proxy-gateway/agent-tools/agent-tools.owner';
import { createAgentToolsRouter } from '@/modules/proxy-gateway/agent-tools/agent-tools.router';
import { createDshOwnerRouter } from '@/modules/proxy-gateway/dsh-sync/dsh-owner.router';
import { dshOwner } from '@/modules/proxy-gateway/dsh-sync/dsh-owner.service';
import { clientConfigOwner } from '@/modules/proxy-gateway/agent-tools/client-config-owner.service';
import { connectionProfilesOwner } from '@/modules/proxy-gateway/connection-profiles/connection-profiles.owner';
import { createConnectionProfilesRouter } from '@/modules/proxy-gateway/connection-profiles/connection-profiles.router';
import { createClientConfigOwnerRouter } from '@/modules/proxy-gateway/agent-tools/client-config-owner.router';
import { createOpenCodeOwnerRouter } from '@/modules/proxy-gateway/opencode-sync/opencode-owner.router';
export type { CoreRpcOperations, CoreRpcWorkLifecycle } from './operations';
import { localAccountOwner } from '@/modules/account/services/local-account-owner.service';
import { createLocalAccountRouter } from '@/modules/account/services/local-account.router';
import { getCloudAccountSwitchStatus } from '@/modules/cloud-account/services/cloud-account-switch-status.service';
import { deleteCloudAccount } from '@/modules/cloud-account/services/cloud-account-deletion.service';
import { serviceConfigService } from '@/modules/config/service-config.service';
import {
  errorDiagnosticOwner,
  createErrorDiagnosticRouter,
} from '@/modules/error-diagnostics/public';
import { ConfigManager } from '@/modules/config/ipc/manager';
import {
  createServiceConfigRouter,
  createAccountAlertPolicyRouter,
} from '@/modules/config/service-config.router';
import { cloudAccountAlertPolicy } from '@/modules/cloud-account/services/cloud-account-alert-policy.service';
import {
  CloudAccountSwitchStatusInputSchema,
  CloudAccountSwitchStatusSchema,
} from '@/modules/cloud-account/services/cloud-account-switch-status.schema';
import { toCloudAccountSwitchStatusError } from '@/modules/cloud-account/services/cloud-account-switch-status.error';
import { localAccountImportCoordinator } from '@/modules/cloud-account/local-import/local-account-import-coordinator.service';
import { createLocalAccountImportRouter } from '@/modules/cloud-account/local-import/transport.router';
import { createCloudAccountCredentialImportRouter } from '@/modules/cloud-account/services/cloud-account-credential-import.transport';
import { importCloudAccountRefreshToken } from '@/modules/cloud-account/services/cloud-account-credential-import.service';
import { accountOwnerEvents } from '@/modules/cloud-account/services/account-owner-events.service';
import { setCloudAccountRouting } from '@/modules/cloud-account/services/cloud-account-routing.service';
import {
  AccountOwnerEventReadInputSchema,
  AccountOwnerEventBatchSchema,
} from '@/modules/cloud-account/services/account-owner-events.schema';
import { createCloudMonitorCoreRouter } from '@/modules/cloud-account/ipc/cloud-monitor-core-router';
import { cloudAccountMonitorControl } from '@/modules/cloud-account/services/cloud-account-monitor-control.service';
import {
  importCloudAccountFile,
  exportCloudAccountFile,
  getCloudAccountImportProgress,
} from '@/modules/cloud-account/services/cloud-account-file.service';
import { localAccountPostImportService } from '@/modules/cloud-account/local-import/local-account-post-import.service';
import {
  CloudAccountImportFileInputSchema,
  CloudAccountExportFileInputSchema,
  CloudAccountImportSummarySchema,
  CloudAccountImportProgressInputSchema,
  CloudAccountImportProgressSchema,
} from '@/modules/cloud-account/services/cloud-account-file.schema';
import { toCloudAccountFileORPCError } from '@/modules/cloud-account/services/cloud-account-file.error';
import {
  OrganizedCloudAccountViewSchema,
  UpdateCloudAccountOrganizationInputSchema,
} from '@/modules/cloud-account/cloud-account-organization.schema';
import { updateCloudAccountOrganization } from '@/modules/cloud-account/persistence/cloud-account-organization';
import { ORPCError, os } from '@orpc/server';
import { z } from 'zod';
import { getNestServerStatus } from '@/server/main';
import { explicitContextCacheManager } from '@/server/gateway/modules/gemini/explicit-context-cache.store';
import { CloudAccountSummarySchema } from '@/modules/cloud-account/services/cloud-account-summary.schema';
import { listCloudAccountSummaries } from '@/modules/cloud-account/services/cloud-account-summary.service';
import {
  CloudAccountViewSchema,
  projectCloudAccountView,
} from '@/modules/cloud-account/services/cloud-account-view';
import { cloudAccountListService } from '@/modules/cloud-account/services/cloud-account-list.service';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { cloudAccountProjectId } from '@/modules/cloud-account/services/cloud-account-project-id.service';
import { createCloudAccountProjectIdProcedures } from '@/modules/cloud-account/ipc/cloud-account-project-id-router';
import {
  CloudAccountMutationResultSchema,
  CloudAccountIdSchema,
  DeleteCloudAccountInputSchema,
  SetCloudAccountProxyInputSchema,
} from '@/modules/cloud-account/services/cloud-account-mutation.schema';
import {
  CloudAccountRoutingResultSchema,
  SetCloudAccountRoutingInputSchema,
} from '@/modules/cloud-account/services/cloud-account-routing.schema';
import { refreshAccountQuotaCore } from '@/modules/cloud-account/services/cloud-account-quota-refresh.service';
import { clearServiceDisabledManually } from '@/modules/cloud-account/services/CloudAccountHealthService';
import { cloudAccountWeeklyWarmupRunner } from '@/modules/cloud-account/services/cloud-account-weekly-warmup-runner';
import { syncIdeAccountView } from '@/modules/cloud-account/services/ide-account-sync.service';
import { SyncFromIdeInputSchema } from '@/modules/cloud-account/services/ide-account-sync.schema';
import { toSyncLocalAccountORPCError } from '@/modules/cloud-account/services/ide-account-sync-error';
import { CloudAccountSecurityStatusSchema } from '@/modules/cloud-account/services/cloud-account-security-status.schema';
import { resolveTrustedAccountValidationUrl } from '@/modules/cloud-account/services/account-validation-link.service';
import { AccountValidationUrlResultSchema } from '@/modules/cloud-account/services/account-validation-link.schema';
import { toAccountValidationLinkORPCError } from '@/modules/cloud-account/services/account-validation-link.error';
import { switchCloudAccountCore } from '@/modules/cloud-account/services/cloud-account-switch.service';
import {
  CoreCloudAccountSwitchInputSchema,
  CloudAccountSwitchResultSchema,
} from '@/modules/cloud-account/services/cloud-account-switch.schema';
import { toCloudAccountSwitchORPCError } from '@/modules/cloud-account/services/cloud-account-switch.error';
import {
  bindCloudIdentityProfile,
  bindCloudIdentityProfileWithPayload,
  deleteCloudIdentityProfileRevision,
  getCloudIdentityProfiles,
  previewGenerateCloudIdentityProfile,
  restoreCloudBaselineProfile,
  restoreCloudIdentityProfileRevision,
} from '@/modules/cloud-account/services/cloud-account-identity-profile.service';
import {
  CloudIdentityProfileAccountInputSchema,
  CloudIdentityProfileBindInputSchema,
  CloudIdentityProfilePayloadInputSchema,
  CloudIdentityProfileRevisionInputSchema,
  CloudIdentityProfileSchema,
  CloudIdentityProfilesSnapshotSchema,
  CloudIdentityProfileMutationResultSchema,
} from '@/modules/cloud-account/services/cloud-account-identity-profile.schema';
import { toCloudIdentityProfileORPCError } from '@/modules/cloud-account/services/cloud-account-identity-profile.error';

import {
  getActiveOAuthClient,
  listOAuthClients,
  setActiveOAuthClient,
} from '@/modules/cloud-account/services/cloud-account-oauth-settings.service';
import {
  ActiveOAuthClientSchema,
  OAuthClientDescriptorSchema,
  SetActiveOAuthClientInputSchema,
  SetActiveOAuthClientResultSchema,
} from '@/modules/cloud-account/services/oauth-client-preference.schema';
import type { CoreService } from '@/core/core-service';
import {
  GatewayStatusSchema,
  ContextCacheStatusSchema,
  GatewayStartInputSchema,
  GatewayStartResultSchema,
  GatewayStopResultSchema,
} from './schema';

export function createCoreRpcOperations(
  core: Pick<
    CoreService,
    | 'startGateway'
    | 'stopGateway'
    | 'manualStartGateway'
    | 'manualStopGateway'
    | 'retryGatewaySaveChoice'
  >,
): CoreRpcOperations & CoreRpcWorkLifecycle {
  const inFlightAccountWork = new Set<Promise<unknown>>();
  let acceptingAccountMutations = true;

  async function runAccountMutation<T>(work: () => Promise<T>): Promise<T> {
    if (!acceptingAccountMutations) {
      throw new Error('Core account mutation is shutting down');
    }
    const task = work();
    inFlightAccountWork.add(task);
    try {
      return await task;
    } finally {
      inFlightAccountWork.delete(task);
    }
  }

  return {
    diagnosticLogs: (until) => readDiagnosticLogs('core', until),
    errorDiagnostics: errorDiagnosticOwner,
    playground: {
      execute: (input, signal) =>
        runAccountMutation(() => playgroundService.execute(input, signal)),
      compare: (input, signal) =>
        runAccountMutation(() => playgroundService.compare(input, signal)),
    },
    ipcCapture: ipcCaptureOwner,
    audit: auditOwner,
    thought: thoughtOwner,
    auditCurl: auditCurlOwner,
    auditFile: auditFileOwner,
    openCode: openCodeOwner,
    userTokens: gatewayUserTokenOwner,
    agentTools: agentToolsOwner,
    dsh: dshOwner,
    clientConfig: clientConfigOwner,
    connectionProfiles: connectionProfilesOwner,
    localAccount: localAccountOwner,
    errorReporting: errorReportingService,
    serviceConfig: {
      read: serviceConfigService.read,
      revealSecret: serviceConfigService.revealSecret,
      update: (input) => runAccountMutation(() => serviceConfigService.update(input)),
      writeSecret: (input) => runAccountMutation(() => serviceConfigService.writeSecret(input)),
      generateKey: () => runAccountMutation(serviceConfigService.generateKey),
    },
    closeAccountMutationAdmission: () => {
      gatewayLifecycleService.closeAdmission();
      acceptingAccountMutations = false;
      ipcCaptureOwner.closeAdmission();
      auditCurlOwner.closeAdmission();
      thoughtOwner.closeAdmission();
      errorDiagnosticOwner.closeAdmission();
      auditOwner.closeAdmission();
      auditFileOwner.closeAdmission();
      openCodeOwner.closeAdmission();
      agentToolsOwner.closeAdmission();
      dshOwner.closeAdmission();
      clientConfigOwner.closeAdmission();
      connectionProfilesOwner.closeAdmission();
      localAccountOwner.closeAdmission();
      cloudAccountAlertPolicy.closeAdmission();
      localAccountImportCoordinator.closeAdmission();
    },
    drainAccountMutations: async () => {
      await gatewayLifecycleService.drain();
      await ipcCaptureOwner.drain();
      await auditCurlOwner.drain();
      await thoughtOwner.drain();
      await errorDiagnosticOwner.drain();
      await auditOwner.drain();
      await auditFileOwner.drain();
      await openCodeOwner.drain();
      await agentToolsOwner.drain();
      await dshOwner.drain();
      await clientConfigOwner.drain();
      await connectionProfilesOwner.drain();
      await localAccountOwner.drain();
      await Promise.allSettled(Array.from(inFlightAccountWork));
      await localAccountImportCoordinator.drain();
      await localAccountPostImportService.drain();
      // Admitted account deletion/import and tool writes can still enqueue configuration work.
      serviceConfigService.closeAdmission();
      await serviceConfigService.drain();
    },
    accountAlertPolicy: {
      read: cloudAccountAlertPolicy.read,
      update: (input) => runAccountMutation(() => cloudAccountAlertPolicy.update(input)),
    },
    localImport: {
      preview: () => localAccountImportCoordinator.preview(),
      confirm: (sessionId) =>
        runAccountMutation(() => localAccountImportCoordinator.confirm(sessionId)),
      discard: (sessionId) => localAccountImportCoordinator.discard(sessionId),
      getPostImportStatus: (taskId) => localAccountImportCoordinator.getPostImportStatus(taskId),
    },
    importCloudAccountCredential: (input) =>
      runAccountMutation(() => importCloudAccountRefreshToken(input)),
    accountSwitchStatus: getCloudAccountSwitchStatus,
    accountEvents: (epoch, after) => accountOwnerEvents.read(epoch, after),
    monitor: {
      ...cloudAccountMonitorControl,
      setAutoSwitchScope: (scope) =>
        runAccountMutation(() => cloudAccountMonitorControl.setAutoSwitchScope(scope)),
      forcePoll: () => runAccountMutation(cloudAccountMonitorControl.forcePoll),
      setAutoSwitchEnabled: (enabled) =>
        runAccountMutation(() => cloudAccountMonitorControl.setAutoSwitchEnabled(enabled)),
      setAutoSwitchModelsConfig: (config) =>
        runAccountMutation(() => cloudAccountMonitorControl.setAutoSwitchModelsConfig(config)),
      setWeeklyWarmupConfig: (config) =>
        runAccountMutation(() => cloudAccountMonitorControl.setWeeklyWarmupConfig(config)),
    },
    gatewayStatus: getNestServerStatus,
    contextCacheStatus: () => {
      if (process.env.PROXY_CONTEXT_CACHE_ENABLED?.trim().toLowerCase() === 'false') {
        return {
          enabled: false,
          stats: explicitContextCacheManager.getStats(),
        };
      }
      const config = ConfigManager.loadConfig();
      const configured = config.proxy.experimental?.context_cache_enabled;
      return {
        enabled: configured !== undefined ? configured : true,
        stats: explicitContextCacheManager.getStats(),
      };
    },
    accountSummaries: listCloudAccountSummaries,
    accountViews: () => cloudAccountListService.listViews(),
    accountFileImport: (filePath, strategy, operationId) =>
      runAccountMutation(() => importCloudAccountFile(filePath, strategy, operationId)),
    accountFileExport: exportCloudAccountFile,
    accountFileImportProgress: getCloudAccountImportProgress,
    accountSecurityStatus: () => ({ state: 'plaintext' }),
    accountValidationUrl: async (accountId) => {
      try {
        return { url: await resolveTrustedAccountValidationUrl(accountId) };
      } catch (error) {
        throw toAccountValidationLinkORPCError(error);
      }
    },
    accountRefreshQuota: (accountId) =>
      runAccountMutation(async () => {
        const account = await refreshAccountQuotaCore(accountId, {
          onPrimarySuccess: (refreshed) => cloudAccountWeeklyWarmupRunner.schedule([refreshed]),
          onRetrySuccess: (refreshed) => cloudAccountWeeklyWarmupRunner.schedule([refreshed]),
        });
        return projectCloudAccountView(account);
      }),
    accountManualWarmup: (accountId) =>
      runAccountMutation(() => cloudAccountWeeklyWarmupRunner.runManual(accountId)),
    accountClearServiceDisabled: (accountId) =>
      runAccountMutation(() => clearServiceDisabledManually(accountId)),
    accountSyncFromIde: (appTarget) =>
      runAccountMutation(async () => {
        try {
          return await syncIdeAccountView(appTarget);
        } catch (error) {
          throw toSyncLocalAccountORPCError(error);
        }
      }),
    accountSwitch: (accountId, appTarget, diagnosticId?: string) =>
      runAccountMutation(async () => {
        await switchCloudAccountCore(accountId, appTarget, { diagnosticId });
        return { success: true };
      }),
    accountProfileGet: getCloudIdentityProfiles,
    accountProfilePreview: previewGenerateCloudIdentityProfile,
    accountProfileBind: (accountId, mode) =>
      runAccountMutation(() => bindCloudIdentityProfile(accountId, mode)),
    accountProfileBindPayload: (accountId, profile) =>
      runAccountMutation(() => bindCloudIdentityProfileWithPayload(accountId, profile)),
    accountProfileRestoreRevision: (accountId, versionId) =>
      runAccountMutation(() => restoreCloudIdentityProfileRevision(accountId, versionId)),
    accountProfileRestoreBaseline: (accountId) =>
      runAccountMutation(() => restoreCloudBaselineProfile(accountId)),
    accountProfileDeleteRevision: (accountId, versionId) =>
      runAccountMutation(async () => {
        await deleteCloudIdentityProfileRevision(accountId, versionId);
        return { success: true };
      }),
    accountSetProxy: async (accountId, proxyUrl) => {
      CloudAccountRepo.setAccountProxy(accountId, proxyUrl);
      return { success: true };
    },
    accountProjectId: {
      getAccountProjectId: cloudAccountProjectId.getAccountProjectId,
      setAccountProjectId: (input) =>
        runAccountMutation(() => cloudAccountProjectId.setAccountProjectId(input)),
      fetchAccountProjectId: (input) =>
        runAccountMutation(() => cloudAccountProjectId.fetchAccountProjectId(input)),
    },
    accountSetRouting: (input) =>
      runAccountMutation(async () => {
        await setCloudAccountRouting(input);
        return { success: true };
      }),
    accountUpdateOrganization: (input) =>
      runAccountMutation(async () => {
        updateCloudAccountOrganization(input);
        return { success: true };
      }),
    accountDelete: (accountId) =>
      runAccountMutation(async () => {
        await deleteCloudAccount(accountId);
        return { success: true };
      }),
    oauthClientList: listOAuthClients,
    oauthClientActive: () => ({ client_key: getActiveOAuthClient() }),
    oauthClientSet: (clientKey) => {
      setActiveOAuthClient(clientKey);
      return { success: true };
    },
    gatewayStart: (port) => core.startGateway(port),
    gatewayManualStart: (port) => runAccountMutation(() => core.manualStartGateway(port)),
    gatewayManualStop: () => runAccountMutation(() => core.manualStopGateway()),
    gatewayRetrySaveChoice: (choice) =>
      runAccountMutation(() => core.retryGatewaySaveChoice(choice)),
    gatewayStop: async () => {
      const success = await core.stopGateway();
      if (!success) {
        throw new Error('Failed to stop gateway');
      }
      return { success: true };
    },
  };
}

export function createCoreRpcRouter(operations: CoreRpcOperations) {
  return os.router({
    ...createCloudAccountProjectIdProcedures(() => operations.accountProjectId),
    gatewayManualStart: os
      .input(z.strictObject({ port: z.number().int().min(1024).max(65535) }))
      .output(GatewayManualStartResultSchema)
      .handler(({ input }) => operations.gatewayManualStart(input.port)),
    gatewayManualStop: os
      .output(GatewayManualStopResultSchema)
      .handler(() => operations.gatewayManualStop()),
    gatewayRetrySaveChoice: os
      .input(GatewayRememberChoiceSchema)
      .output(GatewayChoicePersistenceSchema)
      .handler(({ input }) => operations.gatewayRetrySaveChoice(input)),
    playground: createPlaygroundRouter(operations.playground),
    diagnosticLogs: createDiagnosticLogCoreRouter(operations.diagnosticLogs),
    errorReporting: createErrorReportingRouter(operations.errorReporting),
    ipcCapture: createIpcCaptureRouter(operations.ipcCapture),
    audit: createAuditOwnerRouter(operations.audit),
    thought: createThoughtOwnerRouter(operations.thought),
    errorDiagnostics: createErrorDiagnosticRouter(operations.errorDiagnostics),
    auditCurl: createAuditCurlOwnerRouter(operations.auditCurl),
    auditFile: createAuditFileRouter(operations.auditFile),
    openCode: createOpenCodeOwnerRouter(operations.openCode),
    userTokens: createGatewayUserTokenRouter(operations.userTokens),
    agentTools: createAgentToolsRouter(operations.agentTools),
    dsh: createDshOwnerRouter(operations.dsh ?? dshOwner),
    clientConfig: createClientConfigOwnerRouter(operations.clientConfig),
    connectionProfiles: createConnectionProfilesRouter(operations.connectionProfiles),
    localAccount: createLocalAccountRouter(operations.localAccount),
    accountAlertPolicy: createAccountAlertPolicyRouter(operations.accountAlertPolicy),
    serviceConfig: createServiceConfigRouter(operations.serviceConfig),
    accountFileImport: os
      .input(CloudAccountImportFileInputSchema)
      .output(CloudAccountImportSummarySchema)
      .handler(async ({ input }) => {
        try {
          return await operations.accountFileImport(
            input.filePath,
            input.strategy,
            input.operationId,
          );
        } catch (error) {
          throw toCloudAccountFileORPCError(error, 'import-failed');
        }
      }),
    accountFileImportProgress: os
      .input(CloudAccountImportProgressInputSchema)
      .output(CloudAccountImportProgressSchema.nullable())
      .handler(({ input }) => operations.accountFileImportProgress?.(input.operationId) ?? null),
    accountFileExport: os
      .input(CloudAccountExportFileInputSchema)
      .output(z.strictObject({ status: z.literal('saved') }))
      .handler(async ({ input }) => {
        try {
          return await operations.accountFileExport(
            input.filePath,
            input.stripTokens,
            input.accountIds,
          );
        } catch (error) {
          throw toCloudAccountFileORPCError(error, 'write-failed');
        }
      }),
    localImport: createLocalAccountImportRouter(operations.localImport),
    credentialImport: createCloudAccountCredentialImportRouter(
      operations.importCloudAccountCredential,
    ),
    ...createCloudMonitorCoreRouter(operations.monitor),
    accountSwitchStatus: os
      .input(CloudAccountSwitchStatusInputSchema.optional())
      .output(CloudAccountSwitchStatusSchema)
      .handler(({ input }) => {
        try {
          return operations.accountSwitchStatus(input);
        } catch {
          throw toCloudAccountSwitchStatusError();
        }
      }),
    accountEvents: os
      .input(AccountOwnerEventReadInputSchema)
      .output(AccountOwnerEventBatchSchema)
      .handler(({ input }) => operations.accountEvents(input.epoch, input.after)),
    ping: os.output(z.literal('pong')).handler(() => 'pong' as const),
    gatewayStatus: os.output(GatewayStatusSchema).handler(() => operations.gatewayStatus()),
    contextCacheStatus: os
      .output(ContextCacheStatusSchema)
      .handler(() => operations.contextCacheStatus()),
    accountSummaries: os
      .output(z.array(CloudAccountSummarySchema))
      .handler(() => operations.accountSummaries()),
    accountViews: os
      .output(z.array(OrganizedCloudAccountViewSchema))
      .handler(() => operations.accountViews()),
    accountUpdateOrganization: os
      .input(UpdateCloudAccountOrganizationInputSchema)
      .output(CloudAccountMutationResultSchema)
      .handler(async ({ input }) => {
        try {
          if (!operations.accountUpdateOrganization) {
            throw new Error('Account organization is unavailable');
          }
          return await operations.accountUpdateOrganization(input);
        } catch {
          throw new ORPCError('INTERNAL_SERVER_ERROR', {
            message: 'Could not update account organization',
          });
        }
      }),
    accountSecurityStatus: os
      .output(CloudAccountSecurityStatusSchema)
      .handler(() => operations.accountSecurityStatus()),
    accountValidationUrl: os
      .input(z.strictObject({ accountId: CloudAccountIdSchema }))
      .output(AccountValidationUrlResultSchema)
      .handler(({ input }) => operations.accountValidationUrl(input.accountId)),
    accountRefreshQuota: os
      .input(z.strictObject({ accountId: CloudAccountIdSchema }))
      .output(CloudAccountViewSchema)
      .handler(({ input }) => operations.accountRefreshQuota(input.accountId)),
    accountManualWarmup: os
      .input(z.strictObject({ accountId: CloudAccountIdSchema }))
      .output(ManualWarmupResultSchema)
      .handler(({ input }) => operations.accountManualWarmup(input.accountId)),
    accountClearServiceDisabled: os
      .input(z.strictObject({ accountId: CloudAccountIdSchema }))
      .output(z.void())
      .handler(({ input }) => operations.accountClearServiceDisabled(input.accountId)),
    accountSyncFromIde: os
      .input(SyncFromIdeInputSchema)
      .output(CloudAccountViewSchema.nullable())
      .handler(({ input }) => operations.accountSyncFromIde(input.appTarget)),
    accountSwitch: os
      .input(CoreCloudAccountSwitchInputSchema)
      .output(CloudAccountSwitchResultSchema)
      .handler(async ({ input }) => {
        try {
          return await operations.accountSwitch(
            input.accountId,
            input.appTarget,
            input.diagnosticId,
          );
        } catch (error) {
          throw toCloudAccountSwitchORPCError(error);
        }
      }),
    accountProfileGet: os
      .input(CloudIdentityProfileAccountInputSchema)
      .output(CloudIdentityProfilesSnapshotSchema)
      .handler(async ({ input }) => {
        try {
          return await operations.accountProfileGet(input.accountId);
        } catch (error) {
          throw toCloudIdentityProfileORPCError(error);
        }
      }),
    accountProfilePreview: os.output(CloudIdentityProfileSchema).handler(async () => {
      try {
        return await operations.accountProfilePreview();
      } catch (error) {
        throw toCloudIdentityProfileORPCError(error);
      }
    }),
    accountProfileBind: os
      .input(CloudIdentityProfileBindInputSchema)
      .output(CloudIdentityProfileSchema)
      .handler(async ({ input }) => {
        try {
          return await operations.accountProfileBind(input.accountId, input.mode);
        } catch (error) {
          throw toCloudIdentityProfileORPCError(error);
        }
      }),
    accountProfileBindPayload: os
      .input(CloudIdentityProfilePayloadInputSchema)
      .output(CloudIdentityProfileSchema)
      .handler(async ({ input }) => {
        try {
          return await operations.accountProfileBindPayload(input.accountId, input.profile);
        } catch (error) {
          throw toCloudIdentityProfileORPCError(error);
        }
      }),
    accountProfileRestoreRevision: os
      .input(CloudIdentityProfileRevisionInputSchema)
      .output(CloudIdentityProfileSchema)
      .handler(async ({ input }) => {
        try {
          return await operations.accountProfileRestoreRevision(input.accountId, input.versionId);
        } catch (error) {
          throw toCloudIdentityProfileORPCError(error);
        }
      }),
    accountProfileRestoreBaseline: os
      .input(CloudIdentityProfileAccountInputSchema)
      .output(CloudIdentityProfileSchema)
      .handler(async ({ input }) => {
        try {
          return await operations.accountProfileRestoreBaseline(input.accountId);
        } catch (error) {
          throw toCloudIdentityProfileORPCError(error);
        }
      }),
    accountProfileDeleteRevision: os
      .input(CloudIdentityProfileRevisionInputSchema)
      .output(CloudIdentityProfileMutationResultSchema)
      .handler(async ({ input }) => {
        try {
          return await operations.accountProfileDeleteRevision(input.accountId, input.versionId);
        } catch (error) {
          throw toCloudIdentityProfileORPCError(error);
        }
      }),
    accountSetProxy: os
      .input(SetCloudAccountProxyInputSchema)
      .output(CloudAccountMutationResultSchema)
      .handler(({ input }) => operations.accountSetProxy(input.accountId, input.proxyUrl)),
    accountSetRouting: os
      .input(SetCloudAccountRoutingInputSchema)
      .output(CloudAccountRoutingResultSchema)
      .handler(({ input }) => {
        if (!operations.accountSetRouting) {
          throw new Error('Cloud account routing settings are unavailable');
        }
        return operations.accountSetRouting(input);
      }),
    accountDelete: os
      .input(DeleteCloudAccountInputSchema)
      .output(CloudAccountMutationResultSchema)
      .handler(({ input }) => operations.accountDelete(input.accountId)),
    oauthClientList: os
      .output(z.array(OAuthClientDescriptorSchema))
      .handler(() => operations.oauthClientList()),
    oauthClientActive: os
      .output(ActiveOAuthClientSchema)
      .handler(() => operations.oauthClientActive()),
    oauthClientSet: os
      .input(SetActiveOAuthClientInputSchema)
      .output(SetActiveOAuthClientResultSchema)
      .handler(({ input }) => operations.oauthClientSet(input.clientKey)),
    gatewayStart: os
      .input(GatewayStartInputSchema)
      .output(GatewayStartResultSchema)
      .handler(({ input }) => operations.gatewayStart(input.port)),
    gatewayStop: os.output(GatewayStopResultSchema).handler(() => operations.gatewayStop()),
  });
}

export type CoreRpcRouter = ReturnType<typeof createCoreRpcRouter>;
