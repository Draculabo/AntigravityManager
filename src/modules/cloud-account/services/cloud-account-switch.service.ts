import { noteClientVerification, clearClientVerification } from './client-verification';
import { AcpSwitchError, switchAcpAccount } from './acp-client';
import { OAuthClientRegistryService } from './OAuthClientRegistryService';
import {
  readWslAcpTarget,
  syncWslAfterSwitch,
  prepareLaunchContext,
  confirmMacSharedLogin,
  MacAccountVerificationRequired,
  hasMacSharedLogin,
  prepareClientAccountWrite,
  WindowsAgyCredentialWriteError,
  type ClientAccountStorage,
} from '@/modules/antigravity-runtime';
import { accountOwnerEvents } from './account-owner-events.service';
import { isEmpty, isString } from 'lodash-es';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { CloudAccountDeviceBindingStore } from '@/modules/cloud-account/persistence/cloud-account-device-binding-store';
import { recordCloudAccountSwitchHistory } from '@/modules/cloud-account/persistence/cloud-account-switch-history';
import {
  CloudAccountSwitchHistoryAccountIdSchema,
  type CloudAccountSwitchHistoryTrigger,
} from '@/modules/cloud-account/cloud-account-switch-history.schema';
import type { CloudAccount } from '@/modules/cloud-account/types';
import { logger } from '@/shared/logging/logger';
import {
  ensureGlobalOriginalFromCurrentStorage,
  generateDeviceProfile,
  isIdentityProfileApplyEnabled,
  saveGlobalOriginalProfile,
} from '@/modules/identity-profile/ipc/handler';
import { runWithSwitchGuard } from '@/modules/antigravity-runtime/switch/switchGuard';
import { executeSwitchFlow } from '@/modules/antigravity-runtime/switch/switchFlow';
import type { SwitchFailureReason } from '@/modules/antigravity-runtime/switch/switchMetrics';
import {
  CloudAccountSwitchContext,
  ensureCloudSwitchProjectReady,
} from './cloud-account-switch-context';
import { CloudAccountRefreshContextChangedError } from './cloud-account-refresh-context';
import { GoogleAPIService } from './GoogleAPIService';
import type { CloudSwitchTarget } from '@/shared/platform/antigravityAppTarget';
import { extractErrorMessage } from '@/modules/cloud-account/utils/account-status';
import { withTimingTrace } from '@/shared/observability/timingTrace';
import { getAntigravityVersion } from '@/modules/antigravity-runtime/utils/antigravityVersion';

async function assertWindowsClassicOAuthScope(
  accessToken: string,
  proxyUrl: string | undefined,
  executablePath: string | undefined,
): Promise<void> {
  if (process.platform !== 'win32' || !executablePath) {
    return;
  }
  try {
    await getAntigravityVersion('classic', executablePath);
  } catch {
    return;
  }
  const scopes = await GoogleAPIService.getGrantedScopes(accessToken, proxyUrl);
  if (!scopes.has('https://www.googleapis.com/auth/aicode')) {
    throw new CloudAccountSwitchError('reauth-required');
  }
}
import {
  CloudAccountRefreshBlockedError,
  CloudAccountRefreshService,
  createCloudAccountRefreshRequest,
  isRetryableInvalidGrantRefreshError,
} from './CloudAccountRefreshService';
import {
  markAccountStatusFromError,
  mergeRefreshedToken,
} from './cloud-account-refresh-state.service';
import { CloudAccountSwitchError } from './cloud-account-switch.error';
import type { CloudAccountSwitchErrorCode } from './cloud-account-switch.schema';
import { OperationContext } from '@/shared/observability/operationContext';
import {
  CloudSwitchDiagnosticSchema,
  type CloudSwitchDiagnostic,
} from './operation-diagnostic.schema';
import { classifyOperationCause } from './operation-cause';
import { CredentialReadbackError } from '@/shared/auth/credentialReadbackError';
import { AppError } from '@/shared/errors/appError';
import { captureDeviceBindingWriteGuard } from './cloud-account-device-binding-guard';

type SwitchStage =
  | 'account-lookup'
  | 'launch-preflight'
  | 'identity-profile'
  | 'token-refresh'
  | 'enterprise-project'
  | 'target-prepare'
  | 'switch-execution'
  | 'account-state-update';

export interface CloudAccountSwitchOptions {
  interactiveMacLogin?: boolean;
  expectedAcpRefresh?: string;
  diagnosticId?: string;
  presentationReason?: 'manual' | 'auto';
  trigger?: CloudAccountSwitchHistoryTrigger;
  onSuccess?(account: CloudAccount): Promise<void> | void;
}

function publicFailureCode(reason: SwitchFailureReason): CloudAccountSwitchErrorCode {
  switch (reason) {
    case 'missing_bound_profile':
    case 'apply_device_profile_failed':
      return 'identity-profile-required';
    case 'process_close_failed':
      return 'process-close-failed';
    case 'start_process_failed':
      return 'process-control-failed';
    case 'perform_switch_failed':
      return 'target-write-failed';
    default:
      return 'switch-failed';
  }
}

function diagnosticStageFor(
  stage: SwitchStage,
  reason: SwitchFailureReason,
  error?: unknown,
): CloudSwitchDiagnostic['stage'] {
  if (error instanceof CredentialReadbackError) {
    return 'credential-readback';
  }
  switch (reason) {
    case 'process_close_failed':
      return 'process-close';
    case 'start_process_failed':
      return 'process-start';
    case 'apply_device_profile_failed':
    case 'missing_bound_profile':
      return 'identity-preparation';
    case 'perform_switch_failed':
      return 'target-write';
  }
  switch (stage) {
    case 'account-lookup':
      return 'account-load';
    case 'launch-preflight':
      return 'client-selection';
    case 'token-refresh':
      return 'token-refresh';
    case 'identity-profile':
      return 'identity-preparation';
    case 'account-state-update':
      return 'account-finalize';
    default:
      return 'target-write';
  }
}

function diagnosticReasonFor(
  kind: CloudAccountSwitchErrorCode,
  reason: SwitchFailureReason,
  observed: CloudSwitchDiagnostic['reason'],
  error: unknown,
): CloudSwitchDiagnostic['reason'] {
  if (error instanceof CredentialReadbackError) {
    return 'credential-readback-mismatch';
  }
  if (kind === 'account-not-found') {
    return 'account-not-found';
  }
  if (kind === 'reauth-required') {
    return 'reauth-required';
  }
  if (reason === 'process_close_failed') {
    return 'process-close-failed';
  }
  if (reason === 'start_process_failed') {
    return 'process-start-failed';
  }
  return observed;
}

export function formatSwitchRefreshError(error: unknown): string {
  if (isRetryableInvalidGrantRefreshError(error)) {
    return 'Token refresh was rejected after confirmation. Retry later before reauthorizing the account.';
  }
  if (error instanceof CloudAccountRefreshBlockedError) {
    return 'Token refresh failed repeatedly. Please re-login and complete authorization.';
  }

  const reason = extractErrorMessage(error);
  const normalized = reason.toLowerCase();
  if (
    normalized.includes('unauthorized_client') ||
    normalized.includes('invalid_client') ||
    normalized.includes('invalid_grant')
  ) {
    return `Token refresh failed: OAuth client is not authorized for this account. Please re-login and complete authorization. Raw error: ${reason}`;
  }
  if (
    normalized.includes('verify your account') ||
    normalized.includes('further action is required') ||
    normalized.includes('validation required') ||
    normalized.includes('validation_url') ||
    normalized.includes('appeal_url')
  ) {
    return `Token refresh failed: account requires additional verification. Please finish verification and retry. Raw error: ${reason}`;
  }
  if (
    normalized.includes('resource_exhausted') ||
    normalized.includes('resource has been exhausted')
  ) {
    return `Token refresh failed: account is rate-limited or temporarily restricted (RESOURCE_EXHAUSTED). Please retry later. Raw error: ${reason}`;
  }
  return `Token refresh failed: ${reason}`;
}

async function presentAccountSwitch(
  account: CloudAccount,
  context: CloudAccountSwitchContext,
  appTarget: CloudSwitchTarget | undefined,
  options: CloudAccountSwitchOptions,
): Promise<void> {
  await context.assertCurrent();
  account.status = 'active';
  account.status_reason = undefined;

  logger.shareable('info', 'Switched to the cloud account');
  accountOwnerEvents.publish({
    kind: 'account-switched',
    accountId: account.id,
    target: appTarget ?? 'classic',
    reason: options.presentationReason ?? 'manual',
  });
  try {
    await options.onSuccess?.(account);
  } catch {
    logger.warn('Account switch presentation effect failed');
  }
}

export async function switchCloudAccountCore(
  accountId: string,
  appTarget?: CloudSwitchTarget,
  options: CloudAccountSwitchOptions = {},
): Promise<void> {
  const operation = new OperationContext('cloud-account-switch', options.diagnosticId);
  const startedAt = performance.now();
  let confirmedAccountId: string | null = null;
  let failureStage: CloudSwitchDiagnostic['stage'] | undefined;
  try {
    const acpTarget = appTarget === 'acp' ? readWslAcpTarget() : null;
    await operation.run(() =>
      runWithSwitchGuard(
        'cloud-account-switch',
        async () => {
          let failureCode: CloudAccountSwitchErrorCode = 'switch-failed';
          let stage: SwitchStage = 'account-lookup';
          let storage: ClientAccountStorage | null = null;
          let failureReason: SwitchFailureReason = 'unknown';
          let writeFailure: unknown;
          function setStage(next: SwitchStage) {
            stage = next;
            operation.observe(diagnosticStageFor(next, 'unknown'), 'started');
          }
          operation.observe('account-load', 'started');
          try {
            const account = await CloudAccountRepo.getAccount(accountId);
            if (!account) {
              throw new CloudAccountSwitchError('account-not-found');
            }
            confirmedAccountId =
              CloudAccountSwitchHistoryAccountIdSchema.safeParse(account.id).data ?? null;

            const context = new CloudAccountSwitchContext(account);
            logger.shareable('info', 'Switching to a cloud account');
            setStage('launch-preflight');
            const launchContext =
              appTarget === 'agy' || appTarget === 'acp'
                ? undefined
                : await prepareLaunchContext(appTarget === 'ide' ? 'ide' : 'classic');
            await withTimingTrace(
              'switch.cloud.prepare',
              {
                accountId: account.id,
                appTarget: appTarget || 'classic',
              },
              async (trace) => {
                await context.assertCurrent();
                setStage('identity-profile');
                trace.phaseSync('deviceProfileSetupMs', () => {
                  if (appTarget === 'acp') {
                    return;
                  }
                  if (appTarget !== 'agy') {
                    ensureGlobalOriginalFromCurrentStorage(appTarget, launchContext?.pathOptions);
                  }

                  if (!account.device_profile) {
                    const guard = captureDeviceBindingWriteGuard(account);
                    const generated = generateDeviceProfile();
                    CloudAccountDeviceBindingStore.setDeviceBinding(
                      account.id,
                      generated,
                      'auto_generated',
                      guard,
                    );
                    saveGlobalOriginalProfile(generated);
                    account.device_profile = generated;
                    context.acceptOwnProfile();
                  }
                });

                setStage('token-refresh');
                const tokenRefreshPromise = (async () => {
                  const now = Math.floor(Date.now() / 1000);
                  if (
                    !isString(account.token.refresh_token) ||
                    isEmpty(account.token.refresh_token.trim())
                  ) {
                    logger.shareable(
                      'warn',
                      'The cloud account has no refresh token. The IDE session may expire.',
                    );
                    return;
                  }

                  logger.shareable(
                    'info',
                    'Refreshing the cloud account token before IDE injection',
                  );
                  try {
                    const refreshedToken = await CloudAccountRefreshService.refreshAccessToken(
                      createCloudAccountRefreshRequest(account),
                    );
                    if (
                      process.platform === 'win32' &&
                      (appTarget === undefined || appTarget === 'classic') &&
                      refreshedToken.access_token
                    ) {
                      await assertWindowsClassicOAuthScope(
                        refreshedToken.access_token,
                        account.proxy_url,
                        launchContext?.executablePath,
                      );
                    }
                    const updatedToken = mergeRefreshedToken(account.token, refreshedToken, now);
                    await context.updateRefreshedToken(updatedToken, now);
                    logger.shareable('info', 'Cloud account token refreshed');
                  } catch (error) {
                    logger.warn('Failed to refresh token before IDE injection', error);
                    if (error instanceof CloudAccountRefreshContextChangedError) {
                      throw error;
                    }
                    if (error instanceof CloudAccountSwitchError) {
                      throw error;
                    }
                    await context.assertCurrent(error);
                    await markAccountStatusFromError(account, error, context.guardFor(error));
                    if (error instanceof CloudAccountRefreshBlockedError) {
                      throw new CloudAccountSwitchError('reauth-required');
                    }
                    throw new Error(formatSwitchRefreshError(error), { cause: error });
                  }
                })();

                await trace.phase('tokenRefreshMs', async () => {
                  await tokenRefreshPromise;
                });

                if (
                  !account.token.refresh_token &&
                  process.platform === 'win32' &&
                  (appTarget === undefined || appTarget === 'classic') &&
                  account.token.access_token
                ) {
                  await assertWindowsClassicOAuthScope(
                    account.token.access_token,
                    account.proxy_url,
                    launchContext?.executablePath,
                  );
                }

                setStage('enterprise-project');
                await trace.phase('enterpriseProjectReadyMs', async () => {
                  await ensureCloudSwitchProjectReady(account, context);
                });
              },
            );

            setStage('target-prepare');

            const selectedId = account.id;
            function finalize() {
              setStage('account-state-update');
              CloudAccountRepo.finalizeSwitch(selectedId, appTarget, context.guard);
            }
            if (appTarget === 'acp') {
              await context.assertCurrent();
              const client = OAuthClientRegistryService.selectAuthClient(
                account.token.oauth_client_key,
              );
              failureCode = 'target-write-failed';
              await switchAcpAccount(
                account.token,
                client,
                finalize,
                options.expectedAcpRefresh,
                acpTarget,
              );
              await presentAccountSwitch(account, context, appTarget, options);
              operation.completeSwitch();
              return;
            }
            if (
              process.platform === 'darwin' &&
              hasMacSharedLogin() &&
              options.interactiveMacLogin === true
            ) {
              // Interactive recovery may require the official CLI sign-in flow.
              // Imported credentials must reach the native writer first so a
              // non-interactive switch can update the shared Keychain identity.
              await context.assertCurrent();
              try {
                await confirmMacSharedLogin(account.email, options.interactiveMacLogin === true);
              } catch (error) {
                if (error instanceof MacAccountVerificationRequired) {
                  await context.assertCurrent();
                  noteClientVerification(account.id, error.verificationLink);
                  throw new CloudAccountSwitchError('account-verification-required');
                }
                throw error;
              }
              await context.assertCurrent();
              clearClientVerification(account.id);
            }
            const preparedWrite = await prepareClientAccountWrite(
              {
                email: account.email,
                name: account.name || account.email,
                token: account.token,
                ...(process.platform === 'darwin' && account.device_profile
                  ? { serviceMachineId: account.device_profile.macMachineId }
                  : {}),
              },
              appTarget,
              launchContext?.pathOptions,
            );
            await context.assertCurrent();
            storage = preparedWrite.storage;
            setStage('switch-execution');
            await executeSwitchFlow({
              scope: 'cloud',
              accountEmail: account.email,
              appTarget,
              targetProfile: account.device_profile || null,
              applyFingerprint:
                process.platform === 'darwin'
                  ? Boolean(account.device_profile)
                  : isIdentityProfileApplyEnabled(),
              useCredentialStore: preparedWrite.storage === 'credential-store',
              processExitTimeoutMs: process.platform === 'darwin' ? 20000 : 10000,
              launchContext,
              assertCurrent: context.assertCurrent,
              onFailure: (reason) => {
                failureCode = publicFailureCode(reason);
                failureReason = reason;
              },
              onDiagnosticStage: (next) => operation.observe(next, 'started'),
              onSwitchTrace: (trace) => operation.setSwitchTrace(trace),
              performSwitch: async () => {
                try {
                  await context.assertCurrent();
                  await preparedWrite.write();
                  await context.assertCurrent();
                  writeFailure = undefined;
                } catch (error) {
                  writeFailure = error;
                  throw error;
                }
              },
              afterSwitchSuccess: async () => {
                finalize();
                if (process.platform === 'win32') {
                  await syncWslAfterSwitch(appTarget ?? 'classic', {
                    ...account.token,
                    email: account.email,
                  });
                }
                await presentAccountSwitch(account, context, appTarget, options);
              },
            });
            operation.completeSwitch();
          } catch (error) {
            logger.warn('Cloud account switch stopped before completion', error);
            const kind = error instanceof CloudAccountSwitchError ? error.switchCode : failureCode;
            const recovery =
              error instanceof WindowsAgyCredentialWriteError || error instanceof AcpSwitchError
                ? error
                : undefined;
            const primaryError = recovery
              ? recovery.primary
              : kind === 'target-write-failed' && writeFailure && !(error instanceof AggregateError)
                ? writeFailure
                : error;
            const classified = classifyOperationCause(error);
            const diagnosticStage = diagnosticStageFor(stage, failureReason, primaryError);
            const reason = diagnosticReasonFor(
              kind,
              failureReason,
              classified.primary.reason,
              primaryError,
            );
            const diagnostic = CloudSwitchDiagnosticSchema.parse(
              operation.finish(
                {
                  stage: diagnosticStage,
                  ...classified.primary,
                  reason,
                  target: appTarget ?? 'classic',
                  ...(storage ? { storage } : {}),
                  rollback: recovery?.rollback ?? 'not-attempted',
                  causes: classified.causes,
                  ...(classified.causesTruncated ? { causesTruncated: true } : {}),
                  ...(primaryError instanceof CredentialReadbackError
                    ? { readback: primaryError.matches }
                    : {}),
                },
                false,
                classified.sourceLocations,
              ),
            );
            throw new CloudAccountSwitchError(kind, diagnostic);
          }
        },
        appTarget,
      ),
    );
  } catch (error) {
    if (error instanceof CloudAccountSwitchError && error.diagnostic) {
      failureStage = error.diagnostic.stage;
      throw error;
    }
    failureStage = 'management-transport';
    const classified = classifyOperationCause(error);
    const diagnostic = CloudSwitchDiagnosticSchema.parse(
      operation.finish(
        {
          stage: failureStage,
          ...classified.primary,
          reason:
            error instanceof AppError && error.messageKey === 'process-runtime.busy'
              ? 'locked'
              : classified.primary.reason,
          target: appTarget ?? 'classic',
          rollback: 'not-attempted',
          causes: classified.causes,
          ...(classified.causesTruncated ? { causesTruncated: true } : {}),
        },
        error instanceof AppError && !error.reportToSentry,
        classified.sourceLocations,
      ),
    );
    throw new CloudAccountSwitchError('switch-failed', diagnostic);
  } finally {
    const entry = {
      id: operation.diagnosticId,
      accountId: confirmedAccountId,
      target: appTarget ?? 'classic',
      trigger: options.trigger ?? 'manual',
      timestamp: Date.now(),
      durationMs: Math.round(performance.now() - startedAt),
    };
    try {
      recordCloudAccountSwitchHistory(
        failureStage
          ? { ...entry, result: 'failed', stage: failureStage }
          : { ...entry, result: 'succeeded' },
      );
    } catch {
      logger.warn('Failed to record cloud account switch history');
    }
  }
}
