import type { ManualWarmupResult } from '@/modules/cloud-account/services/weekly-warmup-contract';
import type { LocalAccountOperations } from '@/modules/account/services/local-account-owner.service';
import type { getCloudAccountSwitchStatus } from '@/modules/cloud-account/services/cloud-account-switch-status.service';
import type { ServiceConfigOperations } from '@/modules/config/service-config.service';
import type { CloudAccountAlertPolicyOperations } from '@/modules/cloud-account/services/cloud-account-alert-policy.service';
import type { LocalAccountImportOwner } from '@/modules/cloud-account/local-import/transport.router';
import type { CloudAccountCredentialImport } from '@/modules/cloud-account/services/cloud-account-credential-import.schema';
import type { accountOwnerEvents } from '@/modules/cloud-account/services/account-owner-events.service';
import type { CloudAccountMonitorOperations } from '@/modules/cloud-account/services/cloud-account-monitor-control.service';
import type {
  importCloudAccountFile,
  exportCloudAccountFile,
} from '@/modules/cloud-account/services/cloud-account-file.service';
import type { ImportStrategy } from '@/modules/cloud-account/services/cloud-account-file.schema';
import type { getCloudAccountImportProgress } from '@/modules/cloud-account/services/cloud-account-file.service';
import type { z } from 'zod';
import type { getNestServerStatus } from '@/server/main';
import type { listCloudAccountSummaries } from '@/modules/cloud-account/services/cloud-account-summary.service';
import type { CloudAccountViewSchema } from '@/modules/cloud-account/services/cloud-account-view';
import type { cloudAccountListService } from '@/modules/cloud-account/services/cloud-account-list.service';
import type { CloudAccountMutationResultSchema } from '@/modules/cloud-account/services/cloud-account-mutation.schema';
import type { UpdateCloudAccountOrganizationInput } from '@/modules/cloud-account/cloud-account-organization.schema';
import type { SetCloudAccountRoutingInput } from '@/modules/cloud-account/services/cloud-account-routing.schema';
import type { CloudAccountProjectIdOperations } from '@/modules/cloud-account/services/cloud-account-project-id.schema';
import type { CloudAccountSecurityStatus } from '@/modules/cloud-account/services/cloud-account-security-status.schema';
import type { AccountValidationUrlResultSchema } from '@/modules/cloud-account/services/account-validation-link.schema';
import type { CloudAccountSwitchResultSchema } from '@/modules/cloud-account/services/cloud-account-switch.schema';
import type {
  bindCloudIdentityProfile,
  bindCloudIdentityProfileWithPayload,
  getCloudIdentityProfiles,
  previewGenerateCloudIdentityProfile,
  restoreCloudBaselineProfile,
  restoreCloudIdentityProfileRevision,
} from '@/modules/cloud-account/services/cloud-account-identity-profile.service';
import type { CloudIdentityProfileMutationResultSchema } from '@/modules/cloud-account/services/cloud-account-identity-profile.schema';
import type { DeviceProfile } from '@/modules/identity-profile/types';
import type {
  AntigravityAppTarget,
  CloudSwitchTarget,
} from '@/shared/platform/antigravityAppTarget';
import type { listOAuthClients } from '@/modules/cloud-account/services/cloud-account-oauth-settings.service';
import type {
  ActiveOAuthClientSchema,
  SetActiveOAuthClientResultSchema,
} from '@/modules/cloud-account/services/oauth-client-preference.schema';
import type {
  ContextCacheStatusSchema,
  GatewayStartResultSchema,
  GatewayStopResultSchema,
} from './schema';
import type { AuditCurlOperations } from '@/modules/proxy-gateway/traffic-monitor/audit-curl-owner.service';
import type { OpenCodeOperations } from '@/modules/proxy-gateway/opencode-sync/opencode-owner.service';
import type { GatewayUserTokenOperations } from '@/modules/proxy-gateway/user-tokens/gateway-user-token-owner.service';
import type { AgentToolsOperations } from '@/modules/proxy-gateway/agent-tools/agent-tools.service';
import type { DshOperations } from '@/modules/proxy-gateway/dsh-sync/dsh-owner.service';
import type { ClientConfigOperations } from '@/modules/proxy-gateway/agent-tools/client-config-owner.service';

import type { AuditFileOperations } from '@/modules/proxy-gateway/audit/audit-file-owner.service';
import type { ThoughtOperations } from '@/modules/proxy-gateway/thought-store/thought-owner.service';
import type { AuditOperations } from '@/modules/proxy-gateway/audit/audit-owner.service';
import { ErrorReportingOperations } from '@/modules/config/error-reporting.service';

export interface CoreRpcOperations {
  gatewayManualStart(
    port: number,
  ): Promise<
    import('@/modules/proxy-gateway/services/gateway-management.schema').GatewayManualStartResult
  >;
  gatewayManualStop(): Promise<
    import('@/modules/proxy-gateway/services/gateway-management.schema').GatewayManualStopResult
  >;
  gatewayRetrySaveChoice(
    choice: import('@/modules/proxy-gateway/services/gateway-management.schema').GatewayRememberChoice,
  ): Promise<
    import('@/modules/proxy-gateway/services/gateway-management.schema').GatewayChoicePersistence
  >;
  errorDiagnostics: import('@/modules/error-diagnostics/public').ErrorDiagnosticOperations;
  playground: import('@/modules/proxy-gateway/playground/playground.service').PlaygroundOperations;
  diagnosticLogs: import('@/modules/app-shell/diagnostic-logs/core-router').CoreLogReader;
  errorReporting: ErrorReportingOperations;
  ipcCapture: Pick<
    ReturnType<
      typeof import('@/modules/proxy-gateway/audit/ipc-capture-owner').createIpcCaptureOwner
    >,
    | 'begin'
    | 'prepare'
    | 'appendMetadata'
    | 'beginPrepared'
    | 'payload'
    | 'append'
    | 'finishPayload'
    | 'finish'
    | 'run'
  >;
  auditCurl: AuditCurlOperations;
  thought: ThoughtOperations;
  audit: AuditOperations;
  auditFile: AuditFileOperations;
  openCode: OpenCodeOperations;
  userTokens: GatewayUserTokenOperations;
  agentTools: AgentToolsOperations;
  dsh?: DshOperations;
  clientConfig: ClientConfigOperations;
  connectionProfiles: import('@/modules/proxy-gateway/connection-profiles/connection-profiles.owner').ConnectionProfilesOperations;
  localAccount: LocalAccountOperations;
  accountAlertPolicy: CloudAccountAlertPolicyOperations;
  serviceConfig: ServiceConfigOperations;
  accountSwitchStatus: typeof getCloudAccountSwitchStatus;
  localImport: LocalAccountImportOwner;
  importCloudAccountCredential: CloudAccountCredentialImport;
  accountEvents: typeof accountOwnerEvents.read;
  monitor: CloudAccountMonitorOperations;
  accountFileImport(
    filePath: string,
    strategy: ImportStrategy,
    operationId?: string,
  ): ReturnType<typeof importCloudAccountFile>;
  accountFileExport(
    filePath: string,
    stripTokens: boolean,
    accountIds?: string[],
  ): ReturnType<typeof exportCloudAccountFile>;
  accountFileImportProgress?: typeof getCloudAccountImportProgress;
  gatewayStatus(): ReturnType<typeof getNestServerStatus>;
  contextCacheStatus(): z.infer<typeof ContextCacheStatusSchema>;
  accountSummaries(): ReturnType<typeof listCloudAccountSummaries>;
  accountViews(): ReturnType<typeof cloudAccountListService.listViews>;
  accountSecurityStatus(): CloudAccountSecurityStatus;
  accountValidationUrl(
    accountId: string,
  ): Promise<z.infer<typeof AccountValidationUrlResultSchema>>;
  accountRefreshQuota(accountId: string): Promise<z.infer<typeof CloudAccountViewSchema>>;
  accountManualWarmup(accountId: string): Promise<ManualWarmupResult>;
  accountClearServiceDisabled(accountId: string): Promise<void>;
  accountSyncFromIde(
    appTarget?: AntigravityAppTarget,
  ): Promise<z.infer<typeof CloudAccountViewSchema> | null>;
  accountSwitch(
    accountId: string,
    appTarget?: CloudSwitchTarget,
    diagnosticId?: string,
  ): Promise<z.infer<typeof CloudAccountSwitchResultSchema>>;
  accountProfileGet(accountId: string): ReturnType<typeof getCloudIdentityProfiles>;
  accountProfilePreview(): ReturnType<typeof previewGenerateCloudIdentityProfile>;
  accountProfileBind(
    accountId: string,
    mode: 'capture' | 'generate',
  ): ReturnType<typeof bindCloudIdentityProfile>;
  accountProfileBindPayload(
    accountId: string,
    profile: DeviceProfile,
  ): ReturnType<typeof bindCloudIdentityProfileWithPayload>;
  accountProfileRestoreRevision(
    accountId: string,
    versionId: string,
  ): ReturnType<typeof restoreCloudIdentityProfileRevision>;
  accountProfileRestoreBaseline(accountId: string): ReturnType<typeof restoreCloudBaselineProfile>;
  accountProfileDeleteRevision(
    accountId: string,
    versionId: string,
  ): Promise<z.infer<typeof CloudIdentityProfileMutationResultSchema>>;
  accountSetProxy(
    accountId: string,
    proxyUrl: string | null,
  ): Promise<z.infer<typeof CloudAccountMutationResultSchema>>;
  accountProjectId: CloudAccountProjectIdOperations;
  accountUpdateOrganization?(
    input: UpdateCloudAccountOrganizationInput,
  ): Promise<z.infer<typeof CloudAccountMutationResultSchema>>;
  accountSetRouting?(
    input: SetCloudAccountRoutingInput,
  ): Promise<z.infer<typeof CloudAccountMutationResultSchema>>;
  accountDelete(accountId: string): Promise<z.infer<typeof CloudAccountMutationResultSchema>>;
  oauthClientList(): ReturnType<typeof listOAuthClients>;
  oauthClientActive(): z.infer<typeof ActiveOAuthClientSchema>;
  oauthClientSet(clientKey: string): z.infer<typeof SetActiveOAuthClientResultSchema>;
  gatewayStart(port: number): Promise<z.infer<typeof GatewayStartResultSchema>>;
  gatewayStop(): Promise<z.infer<typeof GatewayStopResultSchema>>;
}

export interface CoreRpcWorkLifecycle {
  closeAccountMutationAdmission(): void;
  drainAccountMutations(): Promise<void>;
}
