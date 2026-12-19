import { MacKeychainProbe } from '@/shared/security/mac-keychain-probe';
import {
  hasOnlySharedAcp,
  reloadAcpPlugin,
  readWslAcpTarget,
  matchWslAcp,
  switchWslAcp,
} from '@/modules/antigravity-runtime';
import { logger } from '@/shared/logging/logger';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { writePrivateFileAtomically } from '@/shared/persistence/privateFile';
import { CredentialReadbackError } from '@/shared/auth/credentialReadbackError';
import { GOOGLE_OAUTH_SCOPES } from '@/shared/auth/googleOAuthScopes';
import type { CloudAccount, CloudTokenData } from '../types';
import type { OAuthClientConfig } from './OAuthClientRegistryService';
import { CloudAccountSwitchError } from './cloud-account-switch.error';

const credential = z.object({
  refresh_token: z.string().trim().min(1),
  project_id: z.string().optional(),
});
const preferences = z.looseObject({ auth: z.looseObject({}).optional() });

function resolveGeminiHome(root: string | undefined, home: string): string {
  if (!root) {
    return path.join(home, '.gemini');
  }
  if (root === '~') {
    return home;
  }
  return root.startsWith('~/') ? path.join(home, root.slice(2)) : root;
}

function directory() {
  const base = resolveGeminiHome(process.env.GEMINI_HOME?.trim(), os.homedir());
  if (!path.isAbsolute(base)) {
    throw new Error('ACP requires an absolute Gemini home');
  }
  const dir = path.join(base, 'antigravity-acp');
  const info = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) {
    throw new Error('Invalid ACP directory');
  }
  return dir;
}

function fileStore(file: string) {
  return {
    read() {
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat) {
        return null;
      }
      if (!stat.isFile()) {
        throw new Error('Invalid ACP file');
      }
      return fs.readFileSync(file, 'utf8');
    },
    write(value: string | null) {
      if (value === null) {
        fs.unlinkSync(file);
      } else {
        writePrivateFileAtomically(file, value);
      }
    },
  };
}

function parse<T>(schema: z.ZodType<T>, raw: string): T {
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    throw new Error('Invalid ACP client data');
  }
}

type Identity = Pick<CloudAccount, 'id' | 'provider'> & {
  token: Pick<CloudTokenData, 'refresh_token'>;
};
function usesKeychain() {
  return os.platform() === 'darwin' && !process.env.GEMINI_HOME?.trim();
}

const acpProbe = new MacKeychainProbe('antigravity-acp');

export async function activeAcpAccountId(accounts: readonly Identity[]): Promise<string> {
  const target = readWslAcpTarget();
  if (target) {
    return matchWslAcp(target, accounts);
  }
  const dir = directory();
  const file = fileStore(path.join(dir, 'acp_token.json')).read();
  const raw = file ?? (usesKeychain() && fs.existsSync(dir) ? await acpProbe.read() : null);
  if (!raw || (await hasOnlySharedAcp(dir))) {
    return '';
  }
  const token = parse(credential, raw);
  const matches = accounts.filter(
    (a) => a.provider === 'google' && a.token.refresh_token === token.refresh_token,
  );
  return matches.length === 1 ? matches[0].id : '';
}

export function hasAcpProfile() {
  try {
    if (readWslAcpTarget()) {
      return true;
    }
    const dir = directory();
    return (
      fs.existsSync(path.join(dir, 'acp_token.json')) || (usesKeychain() && fs.existsSync(dir))
    );
  } catch {
    return false;
  }
}

export class AcpSwitchError extends AggregateError {
  readonly rollback: 'succeeded' | 'failed';
  constructor(
    readonly primary: unknown,
    failures: Error[],
  ) {
    super(
      [primary, ...failures],
      failures.length
        ? 'ACP recovery could not be confirmed'
        : 'ACP switch failed and prior state was restored',
    );
    this.rollback = failures.length ? 'failed' : 'succeeded';
  }
}
interface Store {
  read(): string | null;
  write(value: string | null): void;
}

async function keychainStore(): Promise<Store> {
  const { Entry } = await import('@napi-rs/keyring');
  const entry = new Entry('gemini', 'antigravity-acp');
  return {
    read: () => entry.getPassword() ?? null,
    write(value) {
      if (value === null) {
        entry.deletePassword();
      } else {
        entry.setPassword(value);
      }
    },
  };
}

export async function switchAcpAccount(
  token: Pick<CloudTokenData, 'refresh_token' | 'project_id'> &
    Partial<Pick<CloudTokenData, 'access_token' | 'expiry_timestamp' | 'id_token'>>,
  client: Pick<OAuthClientConfig, 'client_id' | 'client_secret'>,
  finalize: () => void,
  expectedRefresh?: string,
  selectedTarget?: string | null,
) {
  const target = readWslAcpTarget();
  if (selectedTarget !== undefined && target !== selectedTarget) {
    throw new Error('ACP destination changed during switch');
  }
  if (target) {
    const { access_token, expiry_timestamp } = token;
    if (!access_token || !expiry_timestamp || !token.refresh_token.trim()) {
      throw new Error('WSL ACP requires a refreshable sign-in');
    }
    try {
      return await switchWslAcp(
        target,
        { ...token, access_token, expiry_timestamp },
        finalize,
        expectedRefresh,
      );
    } catch (error) {
      if (error instanceof AggregateError) {
        throw new AcpSwitchError(error, [error]);
      }
      throw error;
    }
  }
  const dir = directory();
  if (await hasOnlySharedAcp(dir)) {
    throw new CloudAccountSwitchError('acp-shared-login');
  }
  const session = fileStore(path.join(dir, 'acp_token.json'));
  const settings = fileStore(path.join(dir, 'settings.json'));
  const original = session.read();
  const oldSettings = settings.read();
  const keychain = usesKeychain() ? await keychainStore() : null;
  const stored = keychain?.read() ?? null;
  const authoritative = stored ?? original;
  const previous = authoritative === null ? null : parse(credential, authoritative);
  if (
    expectedRefresh !== undefined &&
    original !== null &&
    parse(credential, original).refresh_token !== expectedRefresh
  ) {
    throw new Error('ACP profile changed during automatic selection');
  }
  if (expectedRefresh !== undefined && previous?.refresh_token !== expectedRefresh) {
    throw new Error('ACP profile changed during automatic selection');
  }
  const config = oldSettings === null ? {} : parse(preferences, oldSettings);
  if (!token.refresh_token?.trim()) {
    throw new Error('ACP requires a refreshable account');
  }
  const project =
    token.project_id?.trim() ||
    (previous?.refresh_token === token.refresh_token ? previous.project_id?.trim() : '');
  const payload = JSON.stringify({
    client_id: client.client_id,
    client_secret: client.client_secret,
    refresh_token: token.refresh_token,
    token_uri: 'https://oauth2.googleapis.com/token',
    scopes: GOOGLE_OAUTH_SCOPES,
    project_id: project || '',
  });
  const changes: { store: Store; before: string | null; after: string }[] = [
    { store: session, before: original, after: payload },
    {
      store: settings,
      before: oldSettings,
      after:
        JSON.stringify({ ...config, auth: { ...config.auth, type: 'oauth-personal' } }, null, 2) +
        '\n',
    },
  ];
  if (keychain) {
    changes.push({ store: keychain, before: stored, after: payload });
    acpProbe.invalidate();
  }
  const written: typeof changes = [];
  try {
    for (const change of changes) {
      if (change.store.read() !== change.before) {
        throw new Error('ACP profile changed during switch');
      }
      if (change.before !== change.after) {
        written.push(change);
        change.store.write(change.after);
      }
    }
    if (changes.some((change) => change.store.read() !== change.after)) {
      throw new CredentialReadbackError('ACP identity verification failed', {});
    }
    finalize();
  } catch (error) {
    const failures: Error[] = [];
    for (const { store, before, after } of written.reverse()) {
      try {
        const current = store.read();
        if (current === after) {
          store.write(before);
        }
        if (store.read() !== before) {
          throw new Error('ACP profile changed externally');
        }
      } catch {
        failures.push(new Error('ACP recovery could not be verified'));
      }
    }
    if (written.length) {
      throw new AcpSwitchError(error, failures);
    }
    throw error;
  }
  // Profile and database have committed. A runtime failure cannot roll back either.
  if (written.length) {
    try {
      if (!(await reloadAcpPlugin(dir))) {
        logger.warn('ACP profile saved. Reload any unverified IDE plugin manually.');
      }
    } catch {
      logger.warn(
        'ACP profile saved. Automatic plugin reload failed. Reload the IDE plugin manually.',
      );
    }
  }
}
