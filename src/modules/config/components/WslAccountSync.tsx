import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipc } from '@/ipc/manager';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { WslAcpTargetSchema, WslTargetsSchema } from '@/modules/antigravity-runtime/wsl-targets';
import { SettingsDisclosureCard } from './SettingsDisclosureCard';

export function WslAccountSync({ collapsible = false }: { collapsible?: boolean } = {}) {
  if (!collapsible) {
    return (
      <>
        <WslSetting acp={false} />
        <WslSetting acp />
      </>
    );
  }

  return <WslAccountSyncCollapsible />;
}

function WslAccountSyncCollapsible() {
  const { t } = useTranslation();
  const targetsQuery = useQuery({
    queryKey: ['wsl-account-targets'],
    queryFn: () => ipc.client.config.wsl.read(),
  });
  const acpQuery = useQuery({
    queryKey: ['wsl-acp-target'],
    queryFn: async () => {
      const target = await ipc.client.config.wsl.readAcp();
      return target ? [target] : [];
    },
  });

  const combinedSummary = [...(targetsQuery.data ?? []), ...(acpQuery.data ?? [])];
  const summary =
    targetsQuery.isPending && acpQuery.isPending
      ? t('common.loading')
      : combinedSummary.length > 0
        ? combinedSummary.join(', ')
        : t('settings.modelMapping.default');

  return (
    <SettingsDisclosureCard title={t('settings.account.wsl-title')} summary={summary}>
      <div className="space-y-4">
        <WslSetting acp={false} />
        <WslSetting acp />
      </div>
    </SettingsDisclosureCard>
  );
}

function WslSetting({ acp }: { acp: boolean }) {
  const { t } = useTranslation();
  const id = acp ? 'wsl-acp-target' : 'wsl-targets';
  const [draft, setDraft] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [acp ? 'wsl-acp-target' : 'wsl-account-targets'],
    queryFn: async () => {
      if (acp) {
        const target = await ipc.client.config.wsl.readAcp();
        return target ? [target] : [];
      }
      return ipc.client.config.wsl.read();
    },
  });
  const save = useMutation({
    mutationFn: async (targets: string[]) => {
      if (acp) {
        await ipc.client.config.wsl.saveAcp(targets[0] ?? null);
      } else {
        await ipc.client.config.wsl.save(targets);
      }
    },
    onSuccess: async () => {
      await query.refetch();
      setDraft(null);
    },
  });
  const value = draft ?? query.data?.join(', ') ?? '';
  const parsed = acp
    ? WslAcpTargetSchema.transform((target) => (target ? [target] : [])).safeParse(
        value.trim() || null,
      )
    : WslTargetsSchema.safeParse(value.trim() ? value.split(',').map((s) => s.trim()) : []);
  return (
    <div className="border-border space-y-2 rounded-lg border p-4">
      <Label htmlFor={id}>
        {t(acp ? 'settings.account.wsl-acp-title' : 'settings.account.wsl-title')}
      </Label>
      <p className="text-muted-foreground text-xs" id={id + '-help'}>
        {t(acp ? 'settings.account.wsl-acp-help' : 'settings.account.wsl-help')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          className="min-w-0 flex-1 basis-52 font-mono text-xs"
          aria-describedby={id + '-help'}
          aria-invalid={!parsed.success}
          placeholder={acp ? 'Ubuntu:alex' : 'Ubuntu:alex, Debian:dev'}
          value={value}
          disabled={!query.data || save.isPending}
          onChange={(e) => {
            save.reset();
            setDraft(e.target.value);
          }}
        />
        <Button
          type="button"
          className="shrink-0"
          disabled={!parsed.success || draft === null || save.isPending || query.isError}
          onClick={() => {
            if (parsed.success) {
              save.mutate(parsed.data);
            }
          }}
        >
          {t(acp ? 'settings.account.wsl-acp-save' : 'settings.account.wsl-save')}
        </Button>
      </div>
      {(!parsed.success || query.isError || save.isError) && (
        <p role="alert" className="text-destructive text-sm">
          {!parsed.success
            ? t(acp ? 'settings.account.wsl-acp-invalid' : 'settings.account.wsl-invalid')
            : t('settings.account.wsl-error')}
        </p>
      )}
    </div>
  );
}
