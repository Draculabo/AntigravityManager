import { z } from 'zod';
import { CloudAccountIdSchema } from './services/cloud-account-mutation.schema';
import { CloudAccountViewSchema } from './services/cloud-account-view';

export const CLOUD_ACCOUNT_ORGANIZATION_BATCH_LIMIT = 64;
export const CLOUD_ACCOUNT_ORGANIZATION_TAG_LIMIT = 8;
export const CLOUD_ACCOUNT_ORGANIZATION_NAME_LIMIT = 32;

export function normalizeCloudAccountOrganizationName(name: string): string {
  return name.trim().normalize().toLowerCase();
}

const OrganizationNameSchema = z
  .string()
  .trim()
  .normalize()
  .min(1)
  .max(CLOUD_ACCOUNT_ORGANIZATION_NAME_LIMIT)
  .refine((name) => !/[,\p{Cc}]/u.test(name));
const OrganizationTagsSchema = z
  .array(OrganizationNameSchema)
  .max(CLOUD_ACCOUNT_ORGANIZATION_TAG_LIMIT)
  .refine((tags) => new Set(tags.map(normalizeCloudAccountOrganizationName)).size === tags.length);

export const CloudAccountOrganizationSchema = z.strictObject({
  alias: OrganizationNameSchema.optional(),
  group: OrganizationNameSchema.nullable(),
  tags: OrganizationTagsSchema,
});
export type CloudAccountOrganization = z.infer<typeof CloudAccountOrganizationSchema>;

export const OrganizedCloudAccountViewSchema = CloudAccountViewSchema.extend({
  organization: CloudAccountOrganizationSchema.optional(),
});
export type OrganizedCloudAccountView = z.infer<typeof OrganizedCloudAccountViewSchema>;

export const UpdateCloudAccountOrganizationInputSchema = z
  .strictObject({
    accountIds: z
      .array(CloudAccountIdSchema)
      .min(1)
      .max(CLOUD_ACCOUNT_ORGANIZATION_BATCH_LIMIT)
      .refine((ids) => new Set(ids).size === ids.length),
    group: OrganizationNameSchema.nullable().optional(),
    alias: OrganizationNameSchema.nullable().optional(),
    tags: OrganizationTagsSchema.optional(),
  })
  .refine(
    (input) => input.group !== undefined || input.tags !== undefined || input.alias !== undefined,
  )
  .refine(
    (input) =>
      (input.tags === undefined && input.alias === undefined) || input.accountIds.length === 1,
  )
  .refine((input) => new TextEncoder().encode(JSON.stringify(input)).byteLength <= 3600);
export type UpdateCloudAccountOrganizationInput = z.infer<
  typeof UpdateCloudAccountOrganizationInputSchema
>;
