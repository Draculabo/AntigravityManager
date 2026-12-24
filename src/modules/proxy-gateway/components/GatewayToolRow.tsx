import { useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Ellipsis, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/components/ui/use-toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  codingToolGatewayUrl,
  getBuiltinCodingTool,
  scopedChatToolIds,
  type BuiltinCodingToolId,
} from '../connection-profiles/builtin-coding-tools';
import { nativeToolConnections } from './gateway-tool-native-connection';
import { GatewayToolSettings } from './GatewayToolSettings';
import {
  applyToolProfile,
  connectToolProfile,
  useGatewayToolProfiles,
} from './gateway-tool-profiles';
import { readClientConfigFailure } from './client-config-failure';
import type { TrafficAuditListInput } from '../audit/traffic-audit.types';

type Tool = BuiltinCodingToolId;
type Action = 'connect' | 'disconnect' | 'restore' | 'revoke';

const trafficClientByTool: Partial<Record<Tool, TrafficAuditListInput['client']>> = {
  claude: 'claude-code',
  codex: 'codex',
  opencode: 'opencode',
  openclaw: 'openclaw',
  hermes: 'hermes',
  'gemini-cli': 'gemini-cli',
};
const recentTrafficWindowMs = 60 * 60_000;
const trafficLinkClass =
  'text-primary focus-visible:ring-ring w-fit rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none';

const dialogCopy = {
  view: ['client-config.tool-settings-title', 'client-config.tool-settings-description'],
  connect: ['agent-tools.configure-title', 'agent-tools.configure-description'],
  disconnect: ['agent-tools.remove-title', 'client-config.tool-disconnect-description'],
  restore: ['agent-tools.restore-title', 'agent-tools.restore-description'],
  revoke: ['agent-tools.revoke-key', 'client-config.tool-revoke-description'],
} as const;

async function completeToolConnection(baseUrl: string, write: Promise<unknown>) {
  await write;
  return { baseUrl, at: Date.now() };
}

export function GatewayToolRow({
  tool,
  baseUrl,
  models,
  hasGatewayKey,
  trafficRecordingEnabled,
}: {
  tool: Tool;
  baseUrl: string;
  models: readonly string[];
  hasGatewayKey: boolean;
  trafficRecordingEnabled: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { name, manualModelSelection } = getBuiltinCodingTool(tool);
  const plannedBaseUrl = codingToolGatewayUrl(tool, baseUrl);
  const adapter = nativeToolConnections[tool];
  const profiles = useGatewayToolProfiles();
  const native = useQuery({
    queryKey: ['gateway', 'tool-connection', tool, baseUrl],
    queryFn: () => adapter?.status(baseUrl),
    enabled: Boolean(adapter),
    retry: false,
  });
  const toolProfiles = profiles.data?.filter((profile) => profile.client === tool) ?? [];
  const applied = toolProfiles.filter((profile) => profile.applied);
  const connected = native.data?.connected || applied.length > 0;
  const loading = profiles.isPending || (Boolean(adapter) && native.isPending);
  const [dialog, setDialog] = useState<Action | 'view' | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncOpenCodeAccounts, setSyncOpenCodeAccounts] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>();
  const [excludedModels, setExcludedModels] = useState<string[]>([]);
  const model = selectedModel && models.includes(selectedModel) ? selectedModel : models[0];
  const canChooseModels = tool === 'droid' || tool === 'opencode';
  const connectionModels = canChooseModels
    ? models.filter((id) => !excludedModels.includes(id))
    : models;
  const [failure, setFailure] = useState<string>();
  const [connectionWrite, setConnectionWrite] = useState<{ baseUrl: string; at: number }>();
  const running = useRef(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const couldDisconnect = connected && profiles.isSuccess;
  const dshProfiles = native.data?.dshProfiles;
  const hasUnconnectedDshProfiles = Boolean(
    dshProfiles?.available.some((profile) => !dshProfiles.connected.includes(profile)),
  );
  const couldConnect =
    profiles.isSuccess &&
    (!connected || hasUnconnectedDshProfiles) &&
    Boolean(model && connectionModels.length) &&
    (hasGatewayKey || tool === 'opencode') &&
    (!adapter || (native.isSuccess && native.data?.available));

  async function reload() {
    await Promise.all([profiles.refetch(), adapter ? native.refetch() : undefined]);
  }

  async function run(action: Action) {
    if (running.current) {
      return;
    }
    running.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      switch (action) {
        case 'connect': {
          if (!couldConnect || !model) {
            return;
          }
          const write = adapter
            ? adapter.connect(plannedBaseUrl, model, connectionModels, native.data, {
                syncOpenCodeAccounts,
              })
            : connectToolProfile(
                tool,
                baseUrl,
                plannedBaseUrl,
                model,
                connectionModels,
                toolProfiles,
              );
          setConnectionWrite(await completeToolConnection(baseUrl, write));
          setSyncOpenCodeAccounts(false);
          break;
        }
        case 'disconnect':
          if (!couldDisconnect) {
            return;
          }
          setConnectionWrite(undefined);
          // Removing the saved connection first can restore fields owned by the native connection.
          for (const profile of applied) {
            await applyToolProfile(profile.id, 'remove');
          }
          if (adapter) {
            const status = await adapter.status(baseUrl);
            if (status.connected) {
              await adapter.disconnect(baseUrl, status);
            }
          }
          break;
        case 'restore':
          if (!profiles.isSuccess || applied.length || !adapter?.restore) {
            return;
          }
          setConnectionWrite(undefined);
          await adapter.restore();
          break;
        case 'revoke':
          if (!profiles.isSuccess || applied.length || !adapter?.revoke) {
            return;
          }
          setConnectionWrite(undefined);
          await adapter.revoke();
          break;
      }
      toast({
        title: t('agent-tools.saved'),
        description: action === 'revoke' ? undefined : t('agent-tools.reopen', { name }),
        variant: 'success',
      });
      setDialog(null);
    } catch (error) {
      setFailure(t('client-config.' + readClientConfigFailure(error)));
      setDialog(null);
    } finally {
      await reload();
      setBusy(false);
      running.current = false;
    }
  }

  const hasError = profiles.isError || native.isError;
  const scopedConnection =
    plannedBaseUrl !== baseUrl &&
    (native.data?.baseUrl === plannedBaseUrl ||
      applied.some((profile) => profile.baseUrl === plannedBaseUrl));
  const trafficClient = scopedConnection
    ? scopedChatToolIds.find((id) => id === tool)
    : trafficClientByTool[tool];
  const canRestore = profiles.isSuccess && !applied.length && native.data?.hasBackup;
  const canRevoke = profiles.isSuccess && !applied.length && native.data?.canRevoke;
  const action = connected ? 'disconnect' : 'connect';
  const actionLabel = t(connected ? 'client-config.tool-disconnect' : 'client-config.tool-connect');
  const status =
    hasError && !couldDisconnect
      ? t('client-config.tool-status-unavailable')
      : connected
        ? t('client-config.connection-unverified')
        : loading
          ? t('agent-tools.loading')
          : native.data?.available === false
            ? t('client-config.quick-dsh-missing')
            : native.data?.replacement
              ? t('agent-tools.custom-address')
              : t('client-config.tool-disconnected');

  const statusDotClass =
    hasError && !couldDisconnect
      ? 'bg-destructive'
      : connected
        ? 'bg-success'
        : 'bg-muted-foreground/60';

  return (
    <section
      aria-labelledby={id}
      className="@container/tool grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 px-4 py-3"
    >
      <div className="contents">
        <div className="col-start-1 row-start-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 self-center">
          <h3 id={id} className="text-foreground text-sm font-semibold wrap-anywhere">
            {name}
          </h3>
          <p className="text-muted-foreground bg-muted flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs">
            <span
              aria-hidden="true"
              className={`size-1.5 shrink-0 rounded-full ${statusDotClass}`}
            />
            <span className="wrap-anywhere">{status}</span>
          </p>
        </div>
        <div className="col-start-2 row-start-1 flex items-center gap-1 self-center justify-self-end @[680px]/tool:col-start-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-describedby={id}
            disabled={busy || ((connected ? !couldDisconnect : !couldConnect) && !hasError)}
            onClick={() => {
              if (hasError && !couldDisconnect) {
                reload();
              } else if (
                (action === 'connect' && native.data?.replacement) ||
                (action === 'disconnect' &&
                  (applied.length > 1 || (applied.length > 0 && native.data?.connected)))
              ) {
                setDialog(action);
              } else {
                run(action);
              }
            }}
          >
            {busy && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
            {hasError && !couldDisconnect ? t('agent-tools.retry') : actionLabel}
          </Button>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menuButton}
                type="button"
                size="icon"
                variant="ghost"
                disabled={busy}
                aria-label={t('client-config.tool-more', { name })}
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog('view')}>
                {t('client-config.tool-view-settings')}
              </DropdownMenuItem>
              {connected && couldConnect && hasUnconnectedDshProfiles && (
                <DropdownMenuItem onSelect={() => run('connect')}>
                  {t('client-config.tool-connect-remaining')}
                </DropdownMenuItem>
              )}
              {canRestore && (
                <DropdownMenuItem onSelect={() => setDialog('restore')}>
                  {t('agent-tools.restore')}
                </DropdownMenuItem>
              )}
              {canRevoke && (
                <DropdownMenuItem onSelect={() => setDialog('revoke')}>
                  {t('agent-tools.revoke-key')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {couldConnect &&
        !connected &&
        !manualModelSelection &&
        tool !== 'opencode' &&
        models.length > 1 && (
          <div className="col-span-full flex flex-wrap items-center gap-x-2 gap-y-1 text-xs @[680px]/tool:col-span-1 @[680px]/tool:col-start-2 @[680px]/tool:row-start-1 @[680px]/tool:justify-end">
            <label htmlFor={`${id}-gateway-model`}>{t('client-config.default-model')}</label>
            <Select value={model} onValueChange={setSelectedModel} disabled={busy}>
              <SelectTrigger id={`${id}-gateway-model`} className="h-7 w-[min(15rem,100%)] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {models.map((model) => (
                  <SelectItem key={model} value={model}>
                    {model}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      {tool === 'opencode' && !connected && couldConnect && (
        <div className="flex items-start gap-2 text-xs">
          <Checkbox
            id={`${id}-sync-accounts`}
            aria-describedby={`${id}-sync-accounts-description`}
            checked={syncOpenCodeAccounts}
            disabled={busy}
            onCheckedChange={(checked) => setSyncOpenCodeAccounts(checked === true)}
          />
          <div>
            <label htmlFor={`${id}-sync-accounts`}>{t('proxy.open-code.sync-accounts')}</label>
            <span
              className="text-muted-foreground mt-1 block"
              id={`${id}-sync-accounts-description`}
            >
              {t('proxy.open-code.sync-accounts-description')}
            </span>
          </div>
        </div>
      )}
      {canChooseModels && !connected && models.length > 1 && (
        <details className="text-muted-foreground text-xs">
          <summary className="w-fit cursor-pointer">{t('proxy.open-code.select-models')}</summary>
          <div className="mt-2 flex max-h-40 flex-col gap-2 overflow-auto">
            {models.map((model) => (
              <label key={model} className="flex w-fit items-center gap-2">
                <Checkbox
                  checked={!excludedModels.includes(model)}
                  disabled={busy}
                  onCheckedChange={(checked) =>
                    setExcludedModels((previous) =>
                      checked === true
                        ? previous.filter((id) => id !== model)
                        : [...previous, model],
                    )
                  }
                />
                {model}
              </label>
            ))}
          </div>
        </details>
      )}
      {connected && !busy && !loading && !hasError && (
        <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {trafficRecordingEnabled ? (
            <>
              <p className="text-muted-foreground">
                {t('client-config.tool-traffic-instructions', { name })}
              </p>
              {!trafficClient && (
                <p className="text-muted-foreground">
                  {t('client-config.tool-traffic-client-unknown')}
                </p>
              )}
              <Link
                className={trafficLinkClass}
                to="/traffic"
                search={() =>
                  ({
                    view: 'requests',
                    page: 0,
                    search: '',
                    tab: 'model',
                    client: trafficClient,
                    from:
                      connectionWrite?.baseUrl === baseUrl
                        ? connectionWrite.at
                        : Date.now() - recentTrafficWindowMs,
                  }) as const
                }
              >
                {t('client-config.tool-traffic-link')}
              </Link>
            </>
          ) : (
            <>
              <p className="text-muted-foreground">
                {t('client-config.tool-traffic-audit-disabled')}
              </p>
              <Link className={trafficLinkClass} to="/proxy" search={{ view: 'settings' }}>
                {t('proxy.workspace.settings')}
              </Link>
            </>
          )}
        </div>
      )}
      {failure && (
        <p role="alert" className="text-destructive text-sm">
          {failure}
        </p>
      )}
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDialog(null);
          }
        }}
      >
        {dialog && (
          <DialogContent
            closeDisabled={busy}
            onCloseAutoFocus={(event) => {
              if (dialog === 'view' || dialog === 'restore' || dialog === 'revoke') {
                event.preventDefault();
                menuButton.current?.focus();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{t(dialogCopy[dialog][0], { name })}</DialogTitle>
              <DialogDescription>{t(dialogCopy[dialog][1], { name })}</DialogDescription>
            </DialogHeader>
            {dialog === 'view' && tool === 'antigravity-cli' && connected && (
              <p className="text-muted-foreground text-sm">
                {t('client-config.agy-managed-launcher')}
              </p>
            )}
            {dialog === 'view' && (
              <GatewayToolSettings
                native={native.data}
                profiles={applied}
                baseUrl={plannedBaseUrl}
                model={tool === 'opencode' || manualModelSelection ? undefined : model}
                state={loading ? 'loading' : hasError ? 'unavailable' : 'ready'}
              />
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDialog(null)}
              >
                {t(dialog === 'view' ? 'common.close' : 'common.cancel')}
              </Button>
              {dialog !== 'view' && (
                <Button
                  type="button"
                  variant={dialog === 'connect' ? 'default' : 'destructive'}
                  disabled={busy}
                  onClick={() => {
                    run(dialog);
                  }}
                >
                  {t('agent-tools.confirm')}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
