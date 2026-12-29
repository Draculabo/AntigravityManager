import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { CredentialStoreTokenInput } from '@/shared/auth/credentialStoreToken';
import { logger } from '@/shared/logging/logger';
import type { ClientAccountCredentials } from './clientAccount';
import { writeIdeStandaloneCredentialPayload } from './ideStandaloneToken';
import { readMacOSKeychain, setMacOSKeychain } from './macosKeychainRead';
import { CredentialReadbackError } from '@/shared/auth/credentialReadbackError';

const NestedRefreshTokenSchema = z.object({ token: z.object({ refresh_token: z.string() }) });
const RefreshTokenSchema = z.object({ refresh_token: z.string() });
const OAUTH_SCOPE =
  'https://www.googleapis.com/auth/userinfo.email openid https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.profile';

export function buildMacOSCredentialPayload(token: CredentialStoreTokenInput) {
  const seconds =
    token.expiry_timestamp > 10_000_000_000
      ? Math.trunc(token.expiry_timestamp / 1000)
      : token.expiry_timestamp;
  const date = new Date(seconds * 1000);
  const expiry = (Number.isFinite(date.getTime()) ? date : new Date())
    .toISOString()
    .replace(/\.(\d{3})Z$/, '.$1000Z');
  return {
    token: {
      access_token: token.access_token,
      token_type: 'Bearer',
      refresh_token: token.refresh_token,
      expiry,
    },
    auth_method: 'consumer',
    ...(token.id_token !== undefined ? { id_token: token.id_token } : {}),
  };
}

/** Decode the padded standard Base64 accepted by the credential format. */
export function decodeMacOSCredentialBase64(value: string): Buffer {
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) {
    throw new Error('Base64 decode failed');
  }
  return bytes;
}

function parseRefreshToken(payload: string): { refreshToken: string } {
  const parsed: unknown = JSON.parse(payload);
  const nested = NestedRefreshTokenSchema.safeParse(parsed);
  if (nested.success) {
    return { refreshToken: nested.data.token.refresh_token };
  }
  const flat = RefreshTokenSchema.safeParse(parsed);
  if (flat.success) {
    return { refreshToken: flat.data.refresh_token };
  }
  throw new Error('Refresh Token not found in keyring payload');
}

function readFileCredentials(): { refreshToken: string } {
  const directory = path.join(os.homedir(), '.gemini');
  try {
    return parseRefreshToken(
      fs.readFileSync(path.join(directory, 'antigravity', 'antigravity-oauth-token'), 'utf8'),
    );
  } catch {
    // A missing or invalid Classic Hub cache falls through to the shared OAuth cache.
  }
  try {
    return parseRefreshToken(
      fs.readFileSync(path.join(directory, 'jetski-standalone-oauth-token'), 'utf8'),
    );
  } catch {
    // A missing or invalid standalone cache falls through to the flat OAuth cache.
  }
  const parsed: unknown = JSON.parse(
    fs.readFileSync(path.join(directory, 'oauth_creds.json'), 'utf8'),
  );
  const credentials = RefreshTokenSchema.parse(parsed);
  return { refreshToken: credentials.refresh_token };
}

/** Search CLI, standalone, then flat OAuth credentials when Keychain is unavailable. */
function readMacOSIdeFilePayload(): string {
  const directory = path.join(os.homedir(), '.gemini');
  for (const file of [
    path.join(directory, 'jetski-standalone-oauth-token'),
    path.join(directory, 'oauth_creds.json'),
  ]) {
    try {
      const payload = fs.readFileSync(file, 'utf8');
      parseRefreshToken(payload);
      return payload;
    } catch {
      // Try the next credential file when this candidate is unavailable or malformed.
    }
  }
  throw new Error('No credential found in macOS IDE credential files');
}

export async function readMacOSCredentialStore(
  allowFileFallback: boolean,
  fresh = false,
): Promise<{ refreshToken: string }> {
  return parseRefreshToken(await readMacOSKeychainPayloadAsync(allowFileFallback, false, fresh));
}

export function readMacOSIdeCredentialPayload(): Promise<string> {
  return readMacOSKeychainPayloadAsync(true, true);
}

async function readMacOSKeychainPayloadAsync(
  allowFileFallback: boolean,
  ide: boolean,
  fresh = false,
) {
  return decodeMacOSKeychainResult(await readMacOSKeychain(fresh), allowFileFallback, ide);
}

function decodeMacOSKeychainResult(
  result: string | null,
  allowFileFallback: boolean,
  ide: boolean,
): string {
  if (result === null) {
    if (allowFileFallback) {
      try {
        return ide
          ? readMacOSIdeFilePayload()
          : JSON.stringify({ refresh_token: readFileCredentials().refreshToken });
      } catch {
        // Only a successfully parsed file can replace a failed Keychain lookup.
      }
    }
    throw new Error('No credential found in macOS Keychain');
  }
  const secret = result.trim();
  const payload = secret.startsWith('go-keyring-base64:')
    ? new TextDecoder('utf8', { fatal: true }).decode(
        decodeMacOSCredentialBase64(secret.slice('go-keyring-base64:'.length)),
      )
    : secret;
  return payload;
}

export async function writeMacOSCredentialStore(token: CredentialStoreTokenInput): Promise<void> {
  const payload = JSON.stringify(buildMacOSCredentialPayload(token));
  await writeMacOSKeychainPayload(payload);
}

export async function writeMacOSKeychainPayload(payload: string): Promise<void> {
  const value = 'go-keyring-base64:' + Buffer.from(payload, 'utf8').toString('base64');
  await setMacOSKeychain(value);
}

export type MacOSCredentialFileTarget = 'classic' | 'ide' | 'agy';

function setPrivatePermissions(file: string): void {
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // File installation remains successful when chmod is unavailable.
  }
}

/** Install shared and target-specific local caches after a successful Keychain write. */
export function syncMacOSCredentialFiles(
  credentials: ClientAccountCredentials,
  target: MacOSCredentialFileTarget,
): void {
  const directory = path.join(os.homedir(), '.gemini');
  fs.mkdirSync(directory, { recursive: true });
  if (target === 'agy') {
    const cliDirectory = path.join(directory, 'antigravity-cli');
    try {
      fs.mkdirSync(cliDirectory, { recursive: true });
      const cliFile = path.join(cliDirectory, 'antigravity-oauth-token');
      fs.writeFileSync(cliFile, buildMacOSIdeCredentialPayload(credentials));
      setPrivatePermissions(cliFile);
    } catch {
      logger.warn('Failed to write Antigravity CLI credential file');
    }
  }
  if (target === 'classic') {
    const hubDirectory = path.join(directory, 'antigravity');
    try {
      fs.mkdirSync(hubDirectory, { recursive: true });
      const hubFile = path.join(hubDirectory, 'antigravity-oauth-token');
      fs.writeFileSync(hubFile, buildMacOSIdeCredentialPayload(credentials));
      setPrivatePermissions(hubFile);
    } catch {
      logger.warn('Failed to write Classic Hub credential file');
    }
  }
  try {
    writeIdeStandaloneCredentialPayload(buildMacOSIdeCredentialPayload(credentials));
  } catch {
    logger.warn('Failed to write standalone credential file');
  }
  writeMacOSOAuthFiles(credentials);
}

/** Encode IDE token fields with account email and an optional root-level ID token. */
export function buildMacOSIdeCredentialPayload(credentials: ClientAccountCredentials): string {
  const payload = buildMacOSCredentialPayload(credentials.token);
  return JSON.stringify({
    token: { ...payload.token, expires_in: 3599 },
    auth_method: payload.auth_method,
    id_token_email: credentials.email,
    ...(credentials.token.id_token !== undefined ? { id_token: credentials.token.id_token } : {}),
  });
}

/** IDE switches mirror standalone and Google caches, leaving the dedicated Agy session alone. */
export function syncMacOSIdeCredentialFiles(
  credentials: ClientAccountCredentials,
  payload: string,
): void {
  try {
    writeIdeStandaloneCredentialPayload(payload);
  } catch {
    logger.warn('Failed to write macOS IDE standalone credential file');
  }
  writeMacOSOAuthFiles(credentials);
}

function encodeMacOSUnifiedPayload(payload: unknown): string {
  return 'go-keyring-base64:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

function decodeMacOSUnifiedPayload(value: string): Record<string, unknown> {
  const raw = value.startsWith('go-keyring-base64:')
    ? new TextDecoder('utf8', { fatal: true }).decode(
        decodeMacOSCredentialBase64(value.slice('go-keyring-base64:'.length)),
      )
    : value;
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Unified credential is not an object');
  }
  const object = parsed as Record<string, unknown>;
  if (!object.token || typeof object.token !== 'object' || Array.isArray(object.token)) {
    throw new Error('Unified credential has no token object');
  }
  return object;
}

function buildMacOSUnifiedPayload(
  existing: Record<string, unknown>,
  credentials: ClientAccountCredentials,
): Record<string, unknown> {
  const token = existing.token as Record<string, unknown>;
  const payload = structuredClone(existing);
  payload.token = {
    ...token,
    ...buildMacOSCredentialPayload(credentials.token).token,
    expires_in: 3599,
  };
  payload.id_token_email = credentials.email;
  if (credentials.token.id_token === undefined) {
    delete payload.id_token;
  } else {
    payload.id_token = credentials.token.id_token;
  }
  return payload;
}

export async function syncMacOSUnifiedCredential(
  credentials: ClientAccountCredentials,
): Promise<void> {
  const marker = path.join(os.homedir(), '.gemini', 'antigravity-unified-session');
  if (!fs.existsSync(marker)) {
    return;
  }
  const existing = await readMacOSKeychain(true, 'antigravity-unified');
  const current = existing
    ? decodeMacOSUnifiedPayload(existing)
    : { auth_method: 'consumer', token: {} };
  const updated = encodeMacOSUnifiedPayload(buildMacOSUnifiedPayload(current, credentials));
  await setMacOSKeychain(updated, 'antigravity-unified');
  const actual = await readMacOSKeychain(true, 'antigravity-unified');
  if (actual !== updated) {
    throw new CredentialReadbackError('Unified macOS credential write could not be confirmed', {
      refreshToken: actual === updated,
    });
  }
}

function writeMacOSOAuthFiles(credentials: ClientAccountCredentials): void {
  const directory = path.join(os.homedir(), '.gemini');
  fs.mkdirSync(directory, { recursive: true });
  const token = credentials.token;
  const oauthFile = path.join(directory, 'oauth_creds.json');
  fs.writeFileSync(
    oauthFile,
    JSON.stringify(
      {
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        token_type: 'Bearer',
        expiry_date:
          token.expiry_timestamp > 10_000_000_000
            ? token.expiry_timestamp
            : token.expiry_timestamp * 1000,
        ...(token.id_token !== undefined ? { id_token: token.id_token } : {}),
        scope: OAUTH_SCOPE,
      },
      null,
      2,
    ),
  );
  setPrivatePermissions(oauthFile);
  const accountsFile = path.join(directory, 'google_accounts.json');
  try {
    fs.writeFileSync(accountsFile, JSON.stringify({ active: credentials.email, old: [] }, null, 2));
  } catch {
    // The OAuth cache is already installed; account-list mirroring is best effort.
  }
  setPrivatePermissions(accountsFile);
}
