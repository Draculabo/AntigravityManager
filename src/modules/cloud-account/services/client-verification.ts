import { z } from 'zod';
import { logger } from '@/shared/logging/logger';
import { CloudAccountSettingsStore } from '../persistence/cloud-account-settings-store';
import { normalizeTrustedGoogleValidationUrl } from '../utils/google-validation-url';
import { CloudAccountIdSchema } from './cloud-account-mutation.schema';

const key = 'pending_client_verification';
const idsSchema = z.array(CloudAccountIdSchema);
const entriesSchema = z.union([
  idsSchema,
  z.array(z.strictObject({ id: CloudAccountIdSchema, url: z.string().url().optional() })),
]);
const links = new Map<string, { url: string; expires: number }>();
let revision = 0;

function pendingEntries(): Map<string, string | undefined> {
  const value = CloudAccountSettingsStore.getSetting(key, [], entriesSchema);
  if (Array.isArray(value) && (value.length === 0 || typeof value[0] === 'string')) {
    return new Map((value as string[]).map((id) => [id, undefined]));
  }
  return new Map(
    (value as Array<{ id: string; url?: string }>).map((entry) => [
      entry.id,
      trustedClientChallenge(entry.url),
    ]),
  );
}

function save(entries: Map<string, string | undefined>): void {
  revision++;
  try {
    CloudAccountSettingsStore.setSetting(
      key,
      [...entries].map(([id, url]) => ({ id, ...(url ? { url } : {}) })),
    );
  } catch {
    logger.warn('Could not save the client verification status');
  }
}

export function trustedClientChallenge(value: string | undefined): string | undefined {
  const trusted = normalizeTrustedGoogleValidationUrl(value);
  if (!trusted) {
    return undefined;
  }
  const url = new URL(trusted);
  if (
    url.hash ||
    !['/challenge', '/signin/challenge', '/v3/signin/challenge', '/v3/signin/continue'].some(
      (path) => url.pathname === path || url.pathname.startsWith(path + '/'),
    )
  ) {
    return undefined;
  }
  for (const param of url.searchParams.keys()) {
    if (
      [
        'code',
        'state',
        'redirect_uri',
        'access_token',
        'refresh_token',
        'id_token',
        'continue',
      ].includes(param.toLowerCase())
    ) {
      return undefined;
    }
  }
  return trusted;
}

export function noteClientVerification(id: string, value?: string): void {
  const entries = pendingEntries();
  const url = trustedClientChallenge(value);
  links.delete(id);
  if (url) {
    links.set(id, { url, expires: Date.now() + 10 * 60_000 });
  }
  entries.set(id, url);
  save(entries);
}

export function clientVerificationLink(id: string): string | undefined {
  const link = links.get(id);
  if (link && link.expires > Date.now()) {
    return link.url;
  }
  links.delete(id);
  const persisted = pendingEntries().get(id);
  if (persisted) {
    links.set(id, { url: persisted, expires: Date.now() + 10 * 60_000 });
    return persisted;
  }
  return undefined;
}

export function clearClientVerification(id: string): void {
  const entries = pendingEntries();
  links.delete(id);
  if (entries.delete(id)) {
    save(entries);
  }
}

export function clientVerificationSnapshot() {
  const start = revision;
  return {
    resolve(accounts: readonly { id: string }[], confirmedId: string) {
      const entries = pendingEntries();
      const visible = new Map<string, { has_link: boolean }>();
      const existing = new Set(accounts.map((account) => account.id));
      const size = entries.size;
      for (const [id, url] of entries) {
        if (url && !links.has(id)) {
          links.set(id, { url, expires: Date.now() + 10 * 60_000 });
        }
        // A slow status probe must never clear a more recent rejection.
        if (start === revision && (confirmedId === id || !existing.has(id))) {
          entries.delete(id);
          links.delete(id);
        } else {
          visible.set(id, { has_link: Boolean(clientVerificationLink(id)) });
        }
      }
      if (entries.size !== size) {
        save(entries);
      }
      return visible;
    },
  };
}
