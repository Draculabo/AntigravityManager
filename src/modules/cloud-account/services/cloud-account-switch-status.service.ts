import { randomUUID } from 'node:crypto';
import { getSwitchMetricsSnapshot } from '@/modules/antigravity-runtime/switch/switchMetrics';
import { getSwitchGuardSnapshot } from '@/modules/antigravity-runtime/switch/switchGuard';
import { getDeviceHardeningSnapshot } from '@/modules/identity-profile/ipc/handler';
import {
  CloudAccountSwitchStatusSchema,
  DeviceFailureStageSchema,
  type CloudAccountSwitchStatus,
  type CloudAccountSwitchStatusInput,
} from './cloud-account-switch-status.schema';
import { listCloudAccountSwitchHistory } from '../persistence/cloud-account-switch-history';
import { logger } from '@/shared/logging/logger';

const epoch = randomUUID();

export function getCloudAccountSwitchStatus(
  input?: CloudAccountSwitchStatusInput,
): CloudAccountSwitchStatus {
  const metrics = getSwitchMetricsSnapshot();
  const guard = getSwitchGuardSnapshot();
  const hardening = getDeviceHardeningSnapshot();
  const projectBucket = (bucket: typeof metrics.cloud) => ({
    switchSuccess: bucket.switchSuccess,
    switchFailure: bucket.switchFailure,
    rollbackAttempt: bucket.rollbackAttempt,
    rollbackSuccess: bucket.rollbackSuccess,
    rollbackFailure: bucket.rollbackFailure,
    failureReasons: bucket.failureReasons,
    lastFailure: bucket.lastFailure
      ? {
          reason: bucket.lastFailure.reason,
          message: 'Account switch failed.' as const,
          occurredAt: bucket.lastFailure.occurredAt,
        }
      : null,
  });
  const stage = DeviceFailureStageSchema.safeParse(hardening.lastFailureStage);
  let recentSwitches: CloudAccountSwitchStatus['recentSwitches'];
  if (input?.includeRecentSwitches) {
    try {
      recentSwitches = listCloudAccountSwitchHistory();
    } catch {
      logger.shareable('warn', 'Recent cloud account switches are unavailable');
      recentSwitches = null;
    }
  }

  return CloudAccountSwitchStatusSchema.parse({
    provenance: 'account-owner-process',
    ...(recentSwitches !== undefined && { recentSwitches }),
    epoch,
    metrics: { local: projectBucket(metrics.local), cloud: projectBucket(metrics.cloud) },
    guard,
    hardening: {
      ...hardening,
      lastFailureStage:
        hardening.lastFailureStage === null ? null : stage.success ? stage.data : 'unknown',
    },
  });
}
