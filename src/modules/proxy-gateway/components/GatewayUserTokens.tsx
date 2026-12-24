import { useState } from 'react';
import { KeyRound, Plus } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
import { ipc } from '@/ipc/manager';
import { gatewayUserTokenErrorDataSchema } from '../user-tokens/gateway-user-token-owner.schema';
import {
  GATEWAY_USER_TOKEN_PAGE_SIZE,
  type GatewayUserTokenSettings,
  type GatewayUserTokenSummary,
  type IssuedGatewayUserToken,
} from '../user-tokens/gateway-user-token.schema';
import { GatewayUserTokenForm } from './GatewayUserTokenForm';
import { GatewayCallExamples } from './GatewayCallExamples';
import { GatewayUserTokenRow } from './GatewayUserTokenRow';
import type { ProxyExampleModel } from './proxy-example-models';

const tokenQueryKey = ['gateway-user-tokens'] as const;

function readErrorCode(error: unknown) {
  if (!error || typeof error !== 'object' || !('data' in error)) {
    return 'operation-failed';
  }
  const result = gatewayUserTokenErrorDataSchema.safeParse(error.data);
  return result.success ? result.data.gatewayUserTokenCode : 'operation-failed';
}

type Editing = { kind: 'create' } | { kind: 'edit'; token: GatewayUserTokenSummary };

export function GatewayUserTokens({
  baseUrl,
  hasGatewayKey,
  modelOptions,
}: {
  baseUrl: string;
  hasGatewayKey: boolean;
  modelOptions: readonly ProxyExampleModel[];
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [rotateTarget, setRotateTarget] = useState<GatewayUserTokenSummary | null>(null);
  const [reveal, setReveal] = useState<IssuedGatewayUserToken | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<ReturnType<typeof readErrorCode> | null>(null);
  const list = useQuery({
    queryKey: [...tokenQueryKey, offset],
    queryFn: () => ipc.client.gateway.userTokens.list({ offset }),
    refetchInterval: 30_000,
    retry: false,
  });

  async function run(work: () => Promise<void>): Promise<void> {
    setBusy(true);
    setErrorCode(null);
    try {
      await work();
    } catch (error) {
      setErrorCode(readErrorCode(error));
    } finally {
      await queryClient.invalidateQueries({ queryKey: tokenQueryKey });
      setBusy(false);
    }
  }

  function openReveal(issued: IssuedGatewayUserToken): void {
    setCopyState('idle');
    setReveal(issued);
  }

  async function copy(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  }

  function save(settings: GatewayUserTokenSettings): void {
    if (!editing) {
      return;
    }
    run(async () => {
      if (editing.kind === 'create') {
        openReveal(await ipc.client.gateway.userTokens.create(settings));
        setOffset(0);
      } else {
        await ipc.client.gateway.userTokens.update({ id: editing.token.id, settings });
      }
      setEditing(null);
    });
  }

  return (
    <section aria-label={t('proxy.user-tokens.title')} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground max-w-xl text-sm">{t('proxy.user-tokens.intro')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <GatewayCallExamples baseUrl={baseUrl} models={modelOptions} />
          <Button
            disabled={!hasGatewayKey || busy}
            onClick={() => {
              setErrorCode(null);
              setEditing({ kind: 'create' });
            }}
          >
            <Plus aria-hidden="true" />
            {t('proxy.user-tokens.create')}
          </Button>
        </div>
      </div>
      {hasGatewayKey ? null : (
        <div className="border-warning-border bg-warning-soft/60 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 sm:px-5">
          <p className="text-foreground text-sm">
            {t('proxy.user-tokens.error-gateway-key-required')}
          </p>
          <Button asChild size="sm" variant="outline" className="shrink-0">
            <Link to="/proxy" search={{ view: 'settings' }}>
              {t('proxy.user-tokens.open-setup')}
            </Link>
          </Button>
        </div>
      )}
      {errorCode && !editing && (
        <p className="text-destructive text-sm" role="alert">
          {t(`proxy.user-tokens.error-${errorCode}`)}
        </p>
      )}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setEditing(null);
            setErrorCode(null);
          }
        }}
      >
        {editing && (
          <DialogContent
            className="flex max-w-xl flex-col gap-0 overflow-clip p-0"
            closeDisabled={busy}
          >
            <DialogHeader className="shrink-0 px-5 pt-5 pb-4 sm:px-6">
              <DialogTitle>
                {t(
                  editing.kind === 'edit'
                    ? 'proxy.user-tokens.edit-title'
                    : 'proxy.user-tokens.create-title',
                )}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {editing.kind === 'edit'
                  ? editing.token.name
                  : t('proxy.user-tokens.editor-description')}
              </DialogDescription>
            </DialogHeader>
            <GatewayUserTokenForm
              key={editing.kind === 'edit' ? editing.token.id : editing.kind}
              initial={editing.kind === 'edit' ? editing.token : undefined}
              editing={editing.kind === 'edit'}
              busy={busy}
              errorMessage={errorCode ? t('proxy.user-tokens.error-' + errorCode) : undefined}
              modelOptions={modelOptions}
              onSave={save}
              onCancel={() => {
                setEditing(null);
                setErrorCode(null);
              }}
            />
          </DialogContent>
        )}
      </Dialog>
      {list.isPending ? (
        <p className="text-muted-foreground mt-3 text-sm" role="status">
          {t('common.loading')}
        </p>
      ) : null}
      {list.isError ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="text-destructive text-sm" role="alert">
            {t('proxy.user-tokens.list-failed')}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              list.refetch();
            }}
            disabled={list.isFetching}
          >
            {t('action.retry')}
          </Button>
        </div>
      ) : null}
      {list.data?.total === 0 ? (
        <div className="bg-card rounded-lg border px-5 py-8">
          <KeyRound aria-hidden="true" className="text-muted-foreground mb-3 size-5" />
          <p className="font-medium">{t('proxy.user-tokens.empty')}</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {t('proxy.user-tokens.empty-description')}
          </p>
        </div>
      ) : null}
      {list.data?.rows.length ? (
        <div className="bg-card max-w-full overflow-x-auto rounded-lg border">
          <table
            aria-label={t('proxy.user-tokens.title')}
            className="w-full min-w-[43rem] text-start"
          >
            <thead className="bg-muted/50 text-muted-foreground text-xs">
              <tr className="[&>th]:px-4 [&>th]:py-2.5 [&>th]:text-start [&>th]:font-medium">
                <th scope="col">{t('proxy.user-tokens.name')}</th>
                <th scope="col">{t('proxy.user-tokens.status')}</th>
                <th scope="col">{t('proxy.user-tokens.budget')}</th>
                <th scope="col">{t('proxy.user-tokens.access-policy')}</th>
                <th scope="col">{t('proxy.user-tokens.last-used')}</th>
                <th scope="col">
                  <span className="sr-only">{t('proxy.user-tokens.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.rows.map((token) => (
                <GatewayUserTokenRow
                  key={token.id}
                  token={token}
                  now={list.dataUpdatedAt}
                  canIssue={hasGatewayKey}
                  busy={busy}
                  onEdit={() => {
                    setErrorCode(null);
                    setEditing({ kind: 'edit', token });
                  }}
                  onToggle={() => {
                    run(async () => {
                      const settings: GatewayUserTokenSettings = {
                        name: token.name,
                        description: token.description,
                        enabled: !token.enabled,
                        expiresAt: token.expiresAt,
                        models: token.models,
                        allowedCidrs: token.allowedCidrs,
                        requestsPerMinute: token.requestsPerMinute,
                        tokenBudget: token.tokenBudget,
                      };
                      await ipc.client.gateway.userTokens.update({ id: token.id, settings });
                      setEditing(null);
                    });
                  }}
                  onRotate={() => {
                    setErrorCode(null);
                    setRotateTarget(token);
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {list.data && list.data.total > GATEWAY_USER_TOKEN_PAGE_SIZE ? (
        <div className="border-border flex justify-between gap-2 border-t pt-3">
          <Button
            size="sm"
            variant="outline"
            disabled={offset === 0}
            onClick={() => setOffset(offset - GATEWAY_USER_TOKEN_PAGE_SIZE)}
          >
            {t('proxy.user-tokens.previous')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={offset + GATEWAY_USER_TOKEN_PAGE_SIZE >= list.data.total}
            onClick={() => setOffset(offset + GATEWAY_USER_TOKEN_PAGE_SIZE)}
          >
            {t('proxy.user-tokens.next')}
          </Button>
        </div>
      ) : null}
      <Dialog
        open={rotateTarget !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setRotateTarget(null);
          }
        }}
      >
        <DialogContent closeDisabled={busy}>
          <DialogHeader>
            <DialogTitle>
              {t('proxy.user-tokens.rotate-title', { name: rotateTarget?.name })}
            </DialogTitle>
            <DialogDescription>{t('proxy.user-tokens.rotate-description')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setRotateTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={busy || !rotateTarget}
              onClick={() => {
                if (rotateTarget) {
                  run(async () => {
                    try {
                      openReveal(
                        await ipc.client.gateway.userTokens.rotate({ id: rotateTarget.id }),
                      );
                    } finally {
                      setRotateTarget(null);
                    }
                  });
                }
              }}
            >
              {t('proxy.user-tokens.rotate')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={reveal !== null}
        onOpenChange={(open) => {
          if (!open) {
            setReveal(null);
          }
        }}
      >
        {reveal ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {t('proxy.user-tokens.reveal-title', { name: reveal.token.name })}
              </DialogTitle>
              <DialogDescription>{t('proxy.user-tokens.reveal-description')}</DialogDescription>
            </DialogHeader>
            <Input
              aria-label={t('proxy.user-tokens.token-value')}
              className="font-mono"
              autoComplete="off"
              spellCheck={false}
              readOnly
              value={reveal.secret}
            />
            <p className="text-muted-foreground text-xs">
              {t('proxy.user-tokens.connect-help', { baseUrl })}
            </p>
            {copyState === 'idle' ? null : (
              <p role="status" className="text-sm">
                {t(
                  copyState === 'copied'
                    ? 'proxy.user-tokens.copied'
                    : 'proxy.user-tokens.copy-failed',
                )}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  copy(reveal.secret);
                }}
              >
                {t('proxy.user-tokens.copy-token')}
              </Button>
              <Button
                onClick={() => {
                  copy(JSON.stringify({ baseUrl, apiKey: reveal.secret }, null, 2));
                }}
              >
                {t('proxy.user-tokens.copy-connection')}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}
