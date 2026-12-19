import { eq, inArray, like, or } from 'drizzle-orm';
import { accounts, settings } from '@/shared/persistence/database/schema';
import {
  CloudAccountOrganizationSchema,
  normalizeCloudAccountOrganizationName,
  type CloudAccountOrganization,
  type UpdateCloudAccountOrganizationInput,
} from '../cloud-account-organization.schema';
import { getCloudDb, type DrizzleExecutor } from './cloud-account-db';

const PREFIX = 'cloud-account-organization:v1:';
// Older readers strictly validate group/tag JSON. Keep aliases outside that payload.
const ALIAS_PREFIX = 'cloud-account-alias:v1:';

function readOrganization(value: string): CloudAccountOrganization | undefined {
  if (value.length > 4096) {
    return undefined;
  }
  try {
    const parsed = CloudAccountOrganizationSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function listCloudAccountOrganization(): Map<string, CloudAccountOrganization> {
  const { raw, orm } = getCloudDb();
  try {
    const metadata = new Map<string, CloudAccountOrganization>();
    const rows = orm
      .select()
      .from(settings)
      .where(or(like(settings.key, `${PREFIX}%`), like(settings.key, `${ALIAS_PREFIX}%`)))
      .orderBy(settings.key)
      .all();
    for (const row of rows) {
      if (!row.key.startsWith(PREFIX)) {
        continue;
      }
      const organization = readOrganization(row.value);
      if (organization) {
        metadata.set(row.key.slice(PREFIX.length), organization);
      }
    }
    for (const row of rows) {
      if (!row.key.startsWith(ALIAS_PREFIX)) {
        continue;
      }
      const alias = CloudAccountOrganizationSchema.shape.alias.safeParse(row.value);
      if (alias.success && alias.data) {
        const id = row.key.slice(ALIAS_PREFIX.length);
        metadata.set(id, { ...(metadata.get(id) ?? { group: null, tags: [] }), alias: alias.data });
      }
    }
    return metadata;
  } finally {
    raw.close();
  }
}

export function removeCloudAccountOrganization(transaction: DrizzleExecutor, id: string): void {
  transaction
    .delete(settings)
    .where(inArray(settings.key, [`${PREFIX}${id}`, ALIAS_PREFIX + id]))
    .run();
}

export function updateCloudAccountOrganization(input: UpdateCloudAccountOrganizationInput): void {
  const { raw, orm } = getCloudDb();
  try {
    orm.transaction(
      (transaction) => {
        const targets = transaction
          .select({ id: accounts.id })
          .from(accounts)
          .where(inArray(accounts.id, input.accountIds))
          .all();
        if (targets.length !== input.accountIds.length) {
          throw new Error('An account in the selection is unavailable');
        }
        const keys = targets.map(({ id }) => `${PREFIX}${id}`);
        const rows = transaction.select().from(settings).where(inArray(settings.key, keys)).all();
        const previousByKey = new Map(rows.map(({ key, value }) => [key, readOrganization(value)]));

        for (const target of targets) {
          const key = `${PREFIX}${target.id}`;
          const previous = previousByKey.get(key);
          if (input.alias !== undefined) {
            const aliasKey = ALIAS_PREFIX + target.id;
            if (input.alias === null) {
              transaction.delete(settings).where(eq(settings.key, aliasKey)).run();
            } else {
              transaction
                .insert(settings)
                .values({ key: aliasKey, value: input.alias })
                .onConflictDoUpdate({ target: settings.key, set: { value: input.alias } })
                .run();
            }
          }
          if (input.group === undefined && input.tags === undefined) {
            continue;
          }
          const group = input.group === undefined ? (previous?.group ?? null) : input.group;
          const tags = input.tags ?? previous?.tags ?? [];
          if (group === null && tags.length === 0) {
            transaction.delete(settings).where(eq(settings.key, key)).run();
            continue;
          }
          const value = JSON.stringify({ group, tags });
          transaction
            .insert(settings)
            .values({ key, value })
            .onConflictDoUpdate({ target: settings.key, set: { value } })
            .run();
        }
      },
      { behavior: 'immediate' },
    );
  } finally {
    raw.close();
  }
}

export function projectOrganizationGroupNames(
  metadata: Map<string, CloudAccountOrganization>,
): Map<string, string> {
  const groups = new Map<string, string>();
  for (const organization of metadata.values()) {
    if (organization.group) {
      const key = normalizeCloudAccountOrganizationName(organization.group);
      if (!groups.has(key)) {
        groups.set(key, organization.group);
      }
    }
  }
  return groups;
}
