import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Folder, Tag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { updateCloudAccountOrganization } from '../actions/cloud';
import {
  CLOUD_ACCOUNT_ORGANIZATION_BATCH_LIMIT,
  CLOUD_ACCOUNT_ORGANIZATION_NAME_LIMIT,
  CLOUD_ACCOUNT_ORGANIZATION_TAG_LIMIT,
  normalizeCloudAccountOrganizationName,
  UpdateCloudAccountOrganizationInputSchema,
  type OrganizedCloudAccountView,
} from '../cloud-account-organization.schema';
import { QUERY_KEYS } from '../hooks/useCloudAccounts';
import { useAccountSelection, useAccountSelectionStore } from '../stores/AccountSelectionProvider';
import { getSelectedVisibleAccountIds } from '../stores/account-selection';

type OrganizationFilter = { group: string | null; tag: string | null };
type AccountOrganizationView = Pick<OrganizedCloudAccountView, 'id' | 'email' | 'organization'>;

interface CloudAccountOrganizationProps extends OrganizationFilter {
  accounts: readonly AccountOrganizationView[];
  visibleAccountIds: readonly string[];
  onFilterChange: (filter: OrganizationFilter) => void;
}

function collectNames(names: Iterable<string>): Map<string, string> {
  const options = new Map<string, string>();
  for (const name of names) {
    const key = normalizeCloudAccountOrganizationName(name);
    if (!options.has(key)) {
      options.set(key, name);
    }
  }
  return options;
}

export function CloudAccountOrganization({
  accounts,
  visibleAccountIds,
  group,
  tag,
  onFilterChange,
}: CloudAccountOrganizationProps) {
  const { t } = useTranslation();
  const store = useAccountSelectionStore();
  const selectedCount = useAccountSelection(
    (state) => visibleAccountIds.filter((id) => state.selectedIds.has(id)).length,
  );
  const groupNames = collectNames(
    accounts.flatMap(({ organization }) => (organization?.group ? [organization.group] : [])),
  );
  const tags = collectNames(accounts.flatMap(({ organization }) => organization?.tags ?? []));
  const [scope, setScope] = useState<{
    ids: string[];
    single?: AccountOrganizationView;
  } | null>(null);

  function openEditor() {
    const ids = getSelectedVisibleAccountIds(store.getState().selectedIds, visibleAccountIds);
    if (ids.length > 0 && ids.length <= CLOUD_ACCOUNT_ORGANIZATION_BATCH_LIMIT) {
      setScope({
        ids,
        single: ids.length === 1 ? accounts.find(({ id }) => ids[0] === id) : undefined,
      });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 empty:hidden">
      <OrganizationPicker
        label={t('cloud.organization.group-filter')}
        all={t('cloud.organization.all-groups')}
        value={group}
        options={groupNames}
        onChange={(value) => onFilterChange({ group: value, tag })}
      />
      <OrganizationPicker
        label={t('cloud.organization.tag-filter')}
        all={t('cloud.organization.all-tags')}
        value={tag}
        options={tags}
        onChange={(value) => onFilterChange({ group, tag: value })}
      />
      <Button
        type="button"
        variant="outline"
        disabled={selectedCount === 0 || selectedCount > CLOUD_ACCOUNT_ORGANIZATION_BATCH_LIMIT}
        title={
          selectedCount === 0
            ? t('cloud.organization.select-to-edit', '先选择账号，再创建或编辑分组和标签')
            : undefined
        }
        onClick={openEditor}
      >
        <Tag aria-hidden="true" />
        {selectedCount === 0
          ? t('cloud.organization.select-to-edit', '先选择账号，再创建或编辑分组和标签')
          : selectedCount > CLOUD_ACCOUNT_ORGANIZATION_BATCH_LIMIT
            ? t('cloud.organization.selection-limit', {
                limit: CLOUD_ACCOUNT_ORGANIZATION_BATCH_LIMIT,
              })
            : t('cloud.organization.edit')}
      </Button>
      {scope && (
        <OrganizationEditor
          {...scope}
          groups={[...groupNames.values()]}
          onClose={() => setScope(null)}
        />
      )}
    </div>
  );
}

function OrganizationPicker({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: string;
  all: string;
  value: string | null;
  options: Map<string, string>;
  onChange: (value: string | null) => void;
}) {
  return (
    <Select
      disabled={!value && options.size === 0}
      value={value === null ? 'all' : `name:${value}`}
      onValueChange={(next) => onChange(next === 'all' ? null : next.slice('name:'.length))}
    >
      <SelectTrigger aria-label={label} className="h-8 w-auto max-w-36 rounded-md text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{all}</SelectItem>
        {value && !options.has(value) && <SelectItem value={`name:${value}`}>{value}</SelectItem>}
        {[...options].map(([key, name]) => (
          <SelectItem value={`name:${key}`} key={key}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function OrganizationEditor({
  ids,
  single,
  groups,
  onClose,
}: {
  ids: string[];
  single?: AccountOrganizationView;
  groups: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const originalGroup = single?.organization?.group ?? '';
  const originalAlias = single?.organization?.alias ?? '';
  const [alias, setAlias] = useState(originalAlias);
  const originalTags = single?.organization?.tags.join(', ') ?? '';
  const [group, setGroup] = useState(originalGroup);
  const [tags, setTags] = useState(originalTags);
  const [state, setState] = useState<'ready' | 'saving' | 'invalid' | 'failed'>('ready');
  const inFlight = useRef(false);
  const saving = state === 'saving';

  async function save(groupName: string | null) {
    if (inFlight.current) {
      return;
    }
    const parsed = UpdateCloudAccountOrganizationInputSchema.safeParse({
      accountIds: ids,
      ...(single && alias !== originalAlias ? { alias: alias.trim() || null } : {}),
      ...(group !== originalGroup || !single ? { group: groupName } : {}),
      ...(single && tags !== originalTags
        ? {
            tags: tags
              .split(',')
              .map((tag) => tag.trim())
              .filter(Boolean),
          }
        : {}),
    });
    if (!parsed.success) {
      setState('invalid');
      return;
    }
    inFlight.current = true;
    setState('saving');
    try {
      await updateCloudAccountOrganization(parsed.data);
      onClose();
      await client.invalidateQueries({ queryKey: QUERY_KEYS.cloudAccounts });
    } catch {
      setState('failed');
    } finally {
      inFlight.current = false;
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (single || group.trim()) {
      save(group.trim() || null);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          onClose();
        }
      }}
    >
      <DialogContent closeDisabled={saving}>
        <DialogHeader>
          <DialogTitle>{t('cloud.organization.edit-title')}</DialogTitle>
          <DialogDescription>
            {single
              ? t('cloud.organization.edit-single', { email: single.email })
              : t('cloud.organization.edit-many', { count: ids.length })}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="organization-group">{t('cloud.organization.group')}</Label>
            <Input
              id="organization-group"
              list="organization-groups"
              maxLength={CLOUD_ACCOUNT_ORGANIZATION_NAME_LIMIT}
              value={group}
              placeholder={t('cloud.organization.group-placeholder')}
              disabled={saving}
              onChange={(event) => setGroup(event.currentTarget.value)}
            />
            <datalist id="organization-groups">
              {groups.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <p className="text-muted-foreground text-xs">
              {t(single ? 'cloud.organization.group-help' : 'cloud.organization.batch-group-help')}
            </p>
          </div>
          {single && (
            <div className="grid gap-2">
              <Label htmlFor="organization-alias">{t('cloud.organization.alias')}</Label>
              <Input
                id="organization-alias"
                value={alias}
                maxLength={CLOUD_ACCOUNT_ORGANIZATION_NAME_LIMIT}
                disabled={saving}
                onChange={(event) => setAlias(event.currentTarget.value)}
              />
              <Label htmlFor="organization-tags">{t('cloud.organization.tags')}</Label>
              <Input
                id="organization-tags"
                value={tags}
                disabled={saving}
                placeholder={t('cloud.organization.tags-placeholder')}
                onChange={(event) => setTags(event.currentTarget.value)}
              />
              <p className="text-muted-foreground text-xs">
                {t('cloud.organization.tags-help', { limit: CLOUD_ACCOUNT_ORGANIZATION_TAG_LIMIT })}
              </p>
            </div>
          )}
          {(state === 'invalid' || state === 'failed') && (
            <p role="alert" className="text-destructive">
              {state === 'invalid'
                ? t('cloud.organization.invalid-input', {
                    limit: CLOUD_ACCOUNT_ORGANIZATION_NAME_LIMIT,
                  })
                : t('cloud.organization.save-failed')}
            </p>
          )}
          <DialogFooter>
            {!single && (
              <Button type="button" variant="outline" disabled={saving} onClick={() => save(null)}>
                {t('cloud.organization.remove-group')}
              </Button>
            )}
            <Button
              type="submit"
              disabled={
                saving ||
                (single
                  ? group === originalGroup && tags === originalTags && alias === originalAlias
                  : !group.trim())
              }
            >
              {t(saving ? 'cloud.organization.saving' : 'cloud.organization.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CloudAccountOrganizationLabels({
  organization,
}: Pick<AccountOrganizationView, 'organization'>) {
  if (!organization) {
    return null;
  }
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {organization.alias && (
        <span className="text-foreground font-medium">{organization.alias}</span>
      )}
      {organization.group && (
        <span className="inline-flex min-w-0 items-center gap-1">
          <Folder className="size-3 shrink-0" aria-hidden="true" />
          <span className="wrap-anywhere">{organization.group}</span>
        </span>
      )}
      {organization.tags.map((tag) => (
        <span key={tag} className="bg-muted max-w-full rounded px-1.5 py-0.5 wrap-anywhere">
          {tag}
        </span>
      ))}
    </div>
  );
}
