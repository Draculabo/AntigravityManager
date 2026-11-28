import { z } from 'zod';
import { getCurrentAccountInfo } from '@/modules/account/public';
import { readAgyAccountToken, readClientAccountToken } from '@/modules/antigravity-runtime';
import { logger } from '@/shared/logging/logger';
import type { AntigravityAppTarget } from '@/shared/platform/antigravityAppTarget';
import { CloudAccountRepo } from './persistence/cloudHandler';
import { CloudAccountSettingsStore } from './persistence/cloud-account-settings-store';

const emailSchema = z.email().max(254);
const claimsSchema = z.object({ email: emailSchema });

function displayEmail(value: string | undefined): string | null {
  const result = emailSchema.safeParse(value?.trim().toLowerCase());
  return result.success ? result.data : null;
}

async function lastManagedLogin(target: AntigravityAppTarget) {
  try {
    const id = CloudAccountSettingsStore.getActiveAccountIdForTarget(target);
    const account = id ? await CloudAccountRepo.getAccount(id) : undefined;
    return {
      email: account?.provider === 'google' ? displayEmail(account.email) : null,
      mostRecent: account?.is_active === true,
    };
  } catch {
    logger.warn('Could not read the last managed Antigravity login', { target });
    return { email: null, mostRecent: false };
  }
}

function readDesktopLogin(target: 'classic' | 'ide') {
  try {
    const account = getCurrentAccountInfo(target);
    return account.isAuthenticated ? displayEmail(account.email) : null;
  } catch {
    // The account store reports its own read failure. The last successful switch may still exist.
    return null;
  }
}

async function readCliLogin() {
  try {
    const token =
      process.platform === 'win32'
        ? await readClientAccountToken('agy')
        : await readAgyAccountToken();
    const accountEmail = displayEmail(token?.accountEmail);
    if (accountEmail) {
      return accountEmail;
    }
    const claims = token?.idToken?.split('.')[1];
    if (!claims) {
      return null;
    }
    // Claims are used as an account label. This never authenticates a request.
    const parsed = claimsSchema.parse(
      JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')),
    );
    return displayEmail(parsed.email);
  } catch {
    logger.warn('Could not read the stored Antigravity CLI login');
    return null;
  }
}

export async function readLastClientLoginEmails() {
  const [managedApp, managedIde, managedCli, cliLogin] = await Promise.all([
    lastManagedLogin('classic'),
    lastManagedLogin('ide'),
    lastManagedLogin('agy'),
    readCliLogin(),
  ]);
  const app = readDesktopLogin('classic') ?? managedApp.email;
  const ide = readDesktopLogin('ide') ?? managedIde.email;
  // Shared records lack a client tag. A confirmed switch breaks a tie between two known accounts.
  const latestDesktop = [managedApp, managedIde].find(
    ({ email, mostRecent }) => mostRecent && email && (email === app || email === ide),
  );
  const desktop = !app || !ide || app === ide ? (app ?? ide) : (latestDesktop?.email ?? null);
  return { desktop, ide, cli: cliLogin ?? managedCli.email };
}
