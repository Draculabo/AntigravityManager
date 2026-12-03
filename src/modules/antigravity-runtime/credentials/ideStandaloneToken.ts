import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CredentialStoreTokenInput } from '@/shared/auth/credentialStoreToken';
import { CredentialReadbackError } from '@/shared/auth/credentialReadbackError';
import { writePrivateFileAtomically } from '@/shared/persistence/privateFile';
import { buildAntigravityCredentialPayload } from './antigravityCredentialPayload';

export function getIdeStandaloneTokenPath(home = os.homedir()): string {
  return path.join(home, '.gemini', 'jetski-standalone-oauth-token');
}

/** Reject unavailable destinations before closing the IDE; absence is a valid fresh install. */
export function validateIdeStandaloneDestination(): void {
  validateStandaloneTokenPath(getIdeStandaloneTokenPath());
}

function validateStandaloneTokenPath(destination: string, requireFile = false): void {
  let current = destination;
  let checkedWritable = false;
  while (true) {
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
        throw new Error('IDE standalone credential destination is not a regular file or directory');
      }
      if (requireFile && current === destination && !stat.isFile()) {
        throw new Error('Workspace IDE standalone credential destination is not a regular file');
      }
      if (!checkedWritable) {
        fs.accessSync(current, fs.constants.R_OK | fs.constants.W_OK);
        // Atomic replacement also requires write access to an existing file's directory.
        if (stat.isFile()) {
          fs.accessSync(path.dirname(current), fs.constants.W_OK);
        }
        checkedWritable = true;
      }
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
}

export function writeIdeStandaloneToken(token: CredentialStoreTokenInput): void {
  writeIdeStandaloneCredentialPayload(buildAntigravityCredentialPayload(token));
}

/** Platform adapters supply the exact payload also installed in their native store. */
export function writeIdeStandaloneCredentialPayload(payload: string): void {
  writeStandaloneCredentialPayload(getIdeStandaloneTokenPath(), payload);
}

export function prepareWorkspaceIdeStandaloneTokenWrite(
  token: CredentialStoreTokenInput,
  isolatedHome: string,
): () => void {
  const destination = getIdeStandaloneTokenPath(isolatedHome);
  validateStandaloneTokenPath(destination, true);
  const payload = buildAntigravityCredentialPayload(token);
  return () => {
    validateStandaloneTokenPath(destination, true);
    writeStandaloneCredentialPayload(destination, payload);
  };
}

function writeStandaloneCredentialPayload(destination: string, payload: string): void {
  writePrivateFileAtomically(destination, payload);
  if (fs.readFileSync(destination, 'utf8') !== payload) {
    throw new CredentialReadbackError('IDE standalone credential write could not be confirmed', {});
  }
}
