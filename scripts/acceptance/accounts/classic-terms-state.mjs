import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const StorageSchema = z.record(z.string(), z.json());
const EmailSchema = z.string().min(1).max(320).optional();
const FlagSchema = z.enum(['true', 'false']).optional();

/** Inspect the official client's last accepted account without recording identity or changing consent. */
export async function readClassicTermsAcceptance(userDataDirectory, expectedEmail) {
  try {
    const file = path.join(userDataDirectory, 'app_storage.json');
    if ((await fs.stat(file)).size > 1000000) {
      return { state: 'unreadable' };
    }
    const parsed = StorageSchema.safeParse(JSON.parse(await fs.readFile(file, 'utf8')));
    if (!parsed.success) {
      return { state: 'unreadable' };
    }
    const prefix =
      Object.hasOwn(parsed.data, 'agy.onboarding.lastLoginUsername') ||
      Object.hasOwn(parsed.data, 'agy.onboarding.lastLoginIsGcpTos')
        ? 'agy.onboarding.'
        : 'jetski.onboarding.';
    const email = EmailSchema.parse(parsed.data[`${prefix}lastLoginUsername`]);
    const flag = FlagSchema.parse(parsed.data[`${prefix}lastLoginIsGcpTos`]);
    if (!email || flag === undefined) {
      return { state: 'not-recorded' };
    }
    return {
      state: email === expectedEmail ? 'recorded' : 'other-account',
      tosType: flag === 'true' ? 'gcp' : 'standard',
    };
  } catch (error) {
    return { state: error.code === 'ENOENT' ? 'not-recorded' : 'unreadable' };
  }
}
