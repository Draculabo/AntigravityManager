import { logger } from '@/shared/logging/logger';
import { CloudAccountSettingsStore } from '../persistence/cloud-account-settings-store';
import { CloudAccountRepo } from '../persistence/cloudHandler';
import {
  CloudAutoSwitchScopeSchema,
  type CloudAutoSwitchScope,
} from './cloud-account-monitor.schema';

const SETTING_KEY = 'auto_switch_account_scope';

export function getCloudAutoSwitchScope(): CloudAutoSwitchScope {
  try {
    const saved = CloudAccountSettingsStore.readSetting(SETTING_KEY);
    if (saved === undefined) {
      return { mode: 'all' };
    }
    const parsed = CloudAutoSwitchScopeSchema.safeParse(saved);
    if (parsed.success) {
      return parsed.data;
    }
  } catch {
    // An unreadable setting cannot establish permission to switch accounts.
  }
  logger.shareable('warn', 'Automatic switch account scope could not be read');
  return { mode: 'selected', accountIds: [] };
}

export async function setCloudAutoSwitchScope(scope: CloudAutoSwitchScope): Promise<void> {
  if (scope.mode === 'selected' && scope.accountIds.length > 0) {
    const accounts = await CloudAccountRepo.getAccounts();
    const existing = new Set(accounts.map(({ id }) => id));
    if (scope.accountIds.some((id) => !existing.has(id))) {
      throw new Error('An account in the automatic switch selection is unavailable');
    }
  }
  CloudAccountSettingsStore.setSetting(SETTING_KEY, scope);
}
