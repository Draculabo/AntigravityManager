import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';
import { processError } from '../processErrors';
import { detectAgyCliExecutablePath } from '../binary-patch/agyCliPathDetection';

export function resolveMacCliExecutablePath(): string | null {
  return detectAgyCliExecutablePath({ bypassConfig: true });
}

export function hasMacSharedLogin(): boolean {
  return (
    process.platform === 'darwin' &&
    existsSync(path.join(os.homedir(), '.gemini', 'antigravity-unified-session')) &&
    resolveMacCliExecutablePath() !== null
  );
}

export class MacAccountVerificationRequired extends Error {
  readonly #link: string | undefined;
  constructor(link?: string) {
    super('Google account verification required');
    this.name = 'MacAccountVerificationRequired';
    this.#link = link;
  }

  get verificationLink(): string | undefined {
    return this.#link;
  }
}

type SignInResult = 'success' | 'verification-required' | 'failed';

export function classifyMacSignIn(
  code: number | string | null,
  stdout: string,
  stderr: string,
): SignInResult {
  if (code === 0) {
    return 'success';
  }
  // Only classify a completed CLI rejection. Never forward browser URLs or process errors.
  if (code === 1) {
    for (const output of [stderr, stdout]) {
      const message = stripVTControlCharacters(output).toLowerCase().split(/\s+/).join(' ');
      if (
        message.includes('account verification required') ||
        message.includes('account verification is required')
      ) {
        return 'verification-required';
      }
    }
  }
  return 'failed';
}

// Only accept a verification-specific field. Login output also contains OAuth sign-in links.
export function cliVerificationLink(text: string): string | undefined {
  for (const line of stripVTControlCharacters(text).split('\n')) {
    const label = line.indexOf(':');
    if (label < 0) {
      continue;
    }
    const field = line.slice(0, label).trim().toLowerCase();
    if (
      ['validation_url', 'verification_url', 'verification url', 'verify your account'].includes(
        field,
      )
    ) {
      return line.slice(label + 1).trim();
    }
  }
  return undefined;
}

async function requestSignIn(): Promise<boolean> {
  const executable = resolveMacCliExecutablePath();
  if (!executable) {
    return false;
  }
  let verificationLink: string | undefined;
  const result = await new Promise<SignInResult>((resolve) => {
    execFile(
      executable,
      ['login'],
      { timeout: 310_000, maxBuffer: 65536, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const category = classifyMacSignIn(error ? (error.code ?? null) : 0, stdout, stderr);
        if (category === 'verification-required') {
          verificationLink = cliVerificationLink(stderr) ?? cliVerificationLink(stdout);
        }
        resolve(category);
      },
    );
  });
  if (result === 'verification-required') {
    throw new MacAccountVerificationRequired(verificationLink);
  }
  return result === 'success';
}

export async function confirmMacSharedLogin(
  email: string,
  interactive = false,
  cli = { status: readMacCliIdentity, signIn: requestSignIn },
): Promise<void> {
  const expected = email.trim().toLowerCase();
  if (expected && (await cli.status()) === expected) {
    return;
  }
  if (interactive && expected && (await cli.signIn())) {
    if ((await cli.status()) === expected) {
      return;
    }
  }
  throw processError('switched-identity-unconfirmed');
}

export function parseCliLoginStatus(output: string): string | null {
  const prefix = 'Signed in as ';
  const line = output.trim();
  if (!line.startsWith(prefix) || line.includes('\n')) {
    return null;
  }
  const [address] = line.slice(prefix.length).trim().split(' ');
  const email = z.email().safeParse(address);
  return email.success ? email.data.toLowerCase() : null;
}

// Only query the standard installation. Listing accounts must not execute a PATH
// match or a command supplied by imported settings.
export function readMacCliIdentity(): Promise<string | null> {
  const executable = resolveMacCliExecutablePath();
  if (!executable) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    execFile(
      executable,
      ['login', '--status'],
      { timeout: 8000, maxBuffer: 8192, encoding: 'utf8' },
      (error, stdout, stderr) => {
        // Process errors can include raw account details. Only return the parsed identity.
        resolve(error ? null : parseCliLoginStatus(stdout.trim() || stderr));
      },
    );
  });
}
