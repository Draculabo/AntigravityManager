import { clientVerificationSnapshot } from './client-verification';
import { activeAcpAccountId, hasAcpProfile } from './acp-client';
import fs from 'node:fs';
import { getCurrentAccountInfo } from '@/modules/account/public';
import { CloudAccountRepo } from '@/modules/cloud-account/persistence/cloudHandler';
import { CloudAccountSettingsStore } from '@/modules/cloud-account/persistence/cloud-account-settings-store';
import {
  CredentialStoreReadError,
  detectAgyCliExecutablePath,
  hasMacSharedLogin,
  readAgyAccountToken,
  readMacCliIdentity,
  readAntigravityCredentialStoreToken,
  resolveClientAccountStorage,
} from '@/modules/antigravity-runtime';
import { backfillMissingOAuthClientKeyForLegacyAccounts } from '@/modules/cloud-account/services/cloud-account-oauth-settings.service';
import { projectCloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import {
  normalizeCloudAccountOrganizationName,
  type OrganizedCloudAccountView,
} from '../cloud-account-organization.schema';
import {
  listCloudAccountOrganization,
  projectOrganizationGroupNames,
} from '../persistence/cloud-account-organization';
import type { CloudAccount } from '@/modules/cloud-account/types';
import { ConfigManager } from '@/modules/config/ipc/manager';
import { logger } from '@/shared/logging/logger';
import {
  getAntigravityExecutablePath,
  refreshAntigravityProcessCache,
} from '@/shared/platform/paths';

type ListTarget = 'classic' | 'ide';
type ActiveTarget = ListTarget | 'agy';

export interface CloudAccountListDependencies {
  platform?: NodeJS.Platform;
  acpIdentity?(accounts: CloudAccount[]): Promise<string> | undefined;
  getAccounts(): Promise<CloudAccount[]>;
  listOrganization?: typeof listCloudAccountOrganization;
  backfillOAuthClientKeys(accounts: CloudAccount[]): Promise<boolean>;
  refreshProcessCache(target: ListTarget): Promise<unknown>;
  getCurrentAccountInfo(
    target: ListTarget,
  ): Pick<ReturnType<typeof getCurrentAccountInfo>, 'isAuthenticated' | 'email'>;
  usesCredentialStore(target: ListTarget): boolean | Promise<boolean>;
  readAgyAccountToken: typeof readAgyAccountToken;
  readCliIdentity?: typeof readMacCliIdentity;
  sharesDesktopLogin?: () => boolean;
  clientVerification?: typeof clientVerificationSnapshot;
  readSystemAccountToken(): ReturnType<typeof readAntigravityCredentialStoreToken>;
  isClientInstalled(target: ActiveTarget): boolean;
  getActiveAccountId(target: ActiveTarget): string;
  warn(message: string, error: unknown): void;
}

function normalizeAccountEmail(email: string | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

async function resolveActiveAgyAccountId(
  accounts: CloudAccount[],
  deps: CloudAccountListDependencies,
  desktopUsesKeyring: Record<ListTarget, boolean>,
): Promise<string> {
  const fileToken = await deps.readAgyAccountToken().catch((error: unknown) => {
    deps.warn(
      'Failed to read the agy session file during listing',
      error instanceof CredentialStoreReadError ? error.code : 'unavailable',
    );
    return null;
  });
  let token = fileToken;
  if (
    !token &&
    deps.isClientInstalled('agy') &&
    !(desktopUsesKeyring.classic && deps.isClientInstalled('classic')) &&
    !(desktopUsesKeyring.ide && deps.isClientInstalled('ide'))
  ) {
    // A shared credential cannot identify the CLI when an installed desktop also uses it.
    token = await deps.readSystemAccountToken().catch((error: unknown) => {
      deps.warn(
        'Failed to read the system credential store for the CLI badge',
        error instanceof CredentialStoreReadError ? error.code : 'unavailable',
      );
      return null;
    });
  }
  if (!token) {
    return deps.getActiveAccountId('agy');
  }
  const matches = accounts.filter(
    (account) =>
      account.provider === 'google' && account.token.refresh_token === token.refreshToken,
  );
  return matches.length === 1 ? matches[0].id : '';
}

function accountIdForCliEmail(accounts: CloudAccount[], email: string | null): string {
  if (!email) {
    return '';
  }
  const matches = accounts.filter(
    (account) => account.provider === 'google' && normalizeAccountEmail(account.email) === email,
  );
  return matches.length === 1 ? matches[0].id : '';
}

interface ClientIdentities {
  activeClassicAccountId: string;
  classicEmail: string;
  ideUsesCredentialStore: boolean;
  activeIdeAccountId: string;
  ideEmail: string;
  activeAgyAccountId: string;
  acp: string | undefined;
}

function projectClientActivity(account: CloudAccount, identities: ClientIdentities) {
  const {
    activeClassicAccountId,
    classicEmail,
    ideUsesCredentialStore,
    activeIdeAccountId,
    ideEmail,
    activeAgyAccountId,
    acp,
  } = identities;
  const accountEmail = normalizeAccountEmail(account.email);
  const isClassicActive = activeClassicAccountId
    ? activeClassicAccountId === account.id
    : classicEmail === accountEmail;
  const isIdeActive =
    ideUsesCredentialStore && activeIdeAccountId
      ? activeIdeAccountId === account.id
      : ideEmail === accountEmail || (!!activeIdeAccountId && activeIdeAccountId === account.id);
  const isAgyActive = activeAgyAccountId === account.id;
  return projectCloudAccountView({
    ...account,
    is_active: isClassicActive || isIdeActive || isAgyActive || acp === account.id,
    is_active_acp: acp === undefined ? undefined : acp === account.id,
    is_active_classic: isClassicActive,
    is_active_ide: isIdeActive,
    is_active_agy: isAgyActive,
  });
}

/** One list pipeline preserves target-state parity in embedded and standalone runtimes. */
export function createCloudAccountListService(deps: CloudAccountListDependencies) {
  return {
    async listViews(): Promise<OrganizedCloudAccountView[]> {
      let accounts = await deps.getAccounts();
      const backfilled = await deps.backfillOAuthClientKeys(accounts);
      if (backfilled) {
        accounts = await deps.getAccounts();
      }

      const verification = deps.clientVerification?.();
      const [cliEmail] = await Promise.all([
        accounts.length ? deps.readCliIdentity?.() : null,
        deps.refreshProcessCache('classic'),
        deps.refreshProcessCache('ide'),
      ]);

      let classicEmail = '';
      let ideEmail = '';
      try {
        const classicInfo = deps.getCurrentAccountInfo('classic');
        if (classicInfo.isAuthenticated) {
          classicEmail = normalizeAccountEmail(classicInfo.email);
        }
      } catch (error) {
        deps.warn('Failed to read current classic account info during listing', error);
      }
      const classicUsesCredentialStore = await deps.usesCredentialStore('classic');
      const activeClassicAccountId = classicUsesCredentialStore
        ? deps.getActiveAccountId('classic')
        : '';
      const ideUsesCredentialStore = await deps.usesCredentialStore('ide');
      if (!ideUsesCredentialStore) {
        try {
          const ideInfo = deps.getCurrentAccountInfo('ide');
          if (ideInfo.isAuthenticated) {
            ideEmail = normalizeAccountEmail(ideInfo.email);
          }
        } catch (error) {
          deps.warn('Failed to read current ide account info during listing', error);
        }
      }
      const activeIdeAccountId =
        ideUsesCredentialStore || !ideEmail ? deps.getActiveAccountId('ide') : '';
      const activeAgyAccountId =
        cliEmail === undefined
          ? await resolveActiveAgyAccountId(accounts, deps, {
              classic: classicUsesCredentialStore,
              ide: ideUsesCredentialStore,
            })
          : accountIdForCliEmail(accounts, cliEmail);
      let acp: string | undefined;
      try {
        acp = await deps.acpIdentity?.(accounts);
      } catch {
        deps.warn('Could not determine ACP account', 'unavailable');
      }
      const metadata = accounts.length > 0 ? deps.listOrganization?.() : undefined;
      const groupNames = metadata && projectOrganizationGroupNames(metadata);

      // The CLI identity is the live macOS shared-login signal. Older installs
      // can miss the marker file even though Classic and IDE already read the
      // same Keychain account.
      const shared =
        cliEmail !== undefined &&
        (deps.sharesDesktopLogin?.() === true || (deps.platform ?? process.platform) === 'darwin');
      const identities = {
        activeClassicAccountId: shared ? activeAgyAccountId : activeClassicAccountId,
        classicEmail: shared ? '' : classicEmail,
        ideUsesCredentialStore,
        activeIdeAccountId: shared ? activeAgyAccountId : activeIdeAccountId,
        ideEmail: shared ? '' : ideEmail,
        activeAgyAccountId,
        acp,
      };
      const pending = verification?.resolve(accounts, cliEmail ? activeAgyAccountId : '');
      return accounts.map((account) => {
        const view = projectClientActivity(account, identities);
        const state = pending?.get(account.id);
        if (state) {
          view.client_verification = state;
        }
        const organization = metadata?.get(account.id);
        if (!organization) {
          return view;
        }
        const group = organization.group;
        return {
          ...view,
          organization: {
            ...organization,
            group: group
              ? (groupNames?.get(normalizeCloudAccountOrganizationName(group)) ?? group)
              : null,
          },
        };
      });
    },
  };
}

export const cloudAccountListService = createCloudAccountListService({
  acpIdentity: (accounts) => (hasAcpProfile() ? activeAcpAccountId(accounts) : undefined),
  getAccounts: () => CloudAccountRepo.getAccounts(),
  listOrganization: listCloudAccountOrganization,
  backfillOAuthClientKeys: backfillMissingOAuthClientKeyForLegacyAccounts,
  refreshProcessCache: (target) => refreshAntigravityProcessCache(target),
  getCurrentAccountInfo: (target) => getCurrentAccountInfo(target),
  usesCredentialStore: async (target) =>
    (await resolveClientAccountStorage(target)) === 'credential-store',
  readAgyAccountToken: () => readAgyAccountToken(),
  readCliIdentity: process.platform === 'darwin' ? readMacCliIdentity : undefined,
  sharesDesktopLogin: hasMacSharedLogin,
  clientVerification: process.platform === 'darwin' ? clientVerificationSnapshot : undefined,
  readSystemAccountToken: () => readAntigravityCredentialStoreToken({ allowFileFallback: false }),
  isClientInstalled(target) {
    try {
      if (target === 'agy') {
        const configuredPath = ConfigManager.getCachedConfig()?.antigravity_cli_executable;
        return detectAgyCliExecutablePath({ configuredPath }) !== null;
      }
      return fs.existsSync(getAntigravityExecutablePath(target));
    } catch {
      // If desktop ownership is uncertain, the keyring cannot establish CLI identity.
      return target !== 'agy';
    }
  },
  getActiveAccountId: (target) => CloudAccountSettingsStore.getActiveAccountIdForTarget(target),
  warn: (message, error) => logger.warn(message, error),
});
