import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { hasErrorCode } from '@/shared/errors/error-guards';
import { writeFileAtomic } from '@/shared/persistence/atomic-json-file';

const termFields = {
  agy: ['agy.onboarding.lastLoginUsername', 'agy.onboarding.lastLoginIsGcpTos'],
  jetski: ['jetski.onboarding.lastLoginUsername', 'jetski.onboarding.lastLoginIsGcpTos'],
} as const;
export const CLASSIC_TERMS_FIELDS = [...termFields.agy, ...termFields.jetski];
const MAX_FILE_BYTES = 1024 * 1024;
const DocumentSchema = z.record(z.string(), z.json());
const TermsTypeSchema = z.enum(['false', 'true']);
const AcceptanceSchema = z.tuple([z.string().min(1).max(320), TermsTypeSchema]);
const EntrySchema = z.strictObject({
  account: z.string().regex(/^[a-f0-9]{64}$/),
  termsType: TermsTypeSchema,
  namespace: z.literal('agy').optional(),
});
export const TermsHistorySchema = z.strictObject({
  version: z.literal(1),
  revision: z.string().min(1).max(512),
  entries: z.array(EntrySchema).max(256),
});
export type TermsHistory = z.infer<typeof TermsHistorySchema>;
export type TermsDocument = z.infer<typeof DocumentSchema>;
export type AcceptedTerms = Omit<z.infer<typeof EntrySchema>, 'account'> & { email: string };

export function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Reject links and oversized input before parsing either official or Manager-owned state. */
export async function readDocument(file: string): Promise<TermsDocument | null> {
  let stat;
  try {
    stat = await fs.lstat(file);
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null;
    }
    throw new Error('Classic terms storage is unavailable');
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) {
    throw new Error('Classic terms storage is invalid');
  }
  try {
    const input: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
    return DocumentSchema.parse(input);
  } catch {
    throw new Error('Classic terms storage is invalid');
  }
}

export function acceptedTerms(document: TermsDocument | null): AcceptedTerms | null {
  if (!document) {
    return null;
  }
  // After an upgrade the old keys can remain alongside the new official slot.
  const modern = termFields.agy.some((field) => Object.hasOwn(document, field));
  const [username, termsType] = modern ? termFields.agy : termFields.jetski;
  const parsed = AcceptanceSchema.safeParse([document[username], document[termsType]]);
  if (!parsed.success) {
    return null;
  }
  const [email, flag] = parsed.data;
  return { email, termsType: flag, ...(modern ? { namespace: 'agy' } : {}) };
}

export function mergeAcceptance(
  document: TermsDocument,
  acceptance: AcceptedTerms | null,
): TermsDocument {
  const next = { ...document };
  for (const field of CLASSIC_TERMS_FIELDS) {
    delete next[field];
  }
  if (acceptance) {
    const [username, termsType] = termFields[acceptance.namespace ?? 'jetski'];
    next[username] = acceptance.email;
    next[termsType] = acceptance.termsType;
  }
  return next;
}

export async function writeDocument(file: string, document: TermsDocument): Promise<void> {
  const serialized = JSON.stringify(document);
  if (Buffer.byteLength(serialized) > MAX_FILE_BYTES) {
    throw new Error('Classic terms storage exceeds its limit');
  }
  await writeFileAtomic(file, serialized, { mode: 0o600 });
}

export function historyFile(agentDirectory: string, profile: string): string {
  return path.join(agentDirectory, 'classic-terms', digest(profile) + '.json');
}

export async function readHistory(
  file: string,
): Promise<{ state: 'missing' | 'invalid' } | { state: 'valid'; history: TermsHistory }> {
  try {
    const document = await readDocument(file);
    if (!document) {
      return { state: 'missing' };
    }
    const parsed = TermsHistorySchema.safeParse(document);
    return parsed.success ? { state: 'valid', history: parsed.data } : { state: 'invalid' };
  } catch {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) {
      throw new Error('Classic terms history is invalid');
    }
    return { state: 'invalid' };
  }
}
