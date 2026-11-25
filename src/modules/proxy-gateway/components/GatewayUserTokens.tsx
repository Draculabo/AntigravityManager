import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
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
import type { ProxyExampleModel } from './proxy-example-models';

const tokenQueryKey = ['gateway-user-tokens'] as const;

function readErrorCode(error: unknown) {
  if (!error || typeof error !== 'object' || !('data' in error)) {
    return 'operation-failed';
  }
  const result = gatewayUserTokenErrorDataSchema.safeParse(error.data);
  return result.success ? result.data.gatewayUserTokenCode : 'operation-failed';
}

function getTokenStatus(token: GatewayUserTokenSummary, now: number) {
  if (!token.enabled) {
    return 'disabled';
  }
  if (token.expiresAt !== null && token.expiresAt <= now) {
    return 'expired';
  }
  if (token.usage.budgetRemainingTokens === 0) {
    return 'exhausted';
  }
  return 'active';
}

function GatewayUserTokenRow({
  token,
  now,
  canIssue,
  busy,
  onEdit,
  onToggle,
  onRotate,
}: {
  token: GatewayUserTokenSummary;
  now: number;
  canIssue: boolean;
  busy: boolean;
  onEdit(): void;
  onToggle(): void;
  onRotate(): void;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const status = getTokenStatus(token, now);
  const { usage } = token;

  return (
    <li className="space-y-3 py-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="min-w-0 text-sm font-semibold wrap-anywhere">{token.name}</h3>
        <span
          className="text-muted-foreground font-mono text-xs"
          aria-label={t('proxy.user-tokens.ending', { suffix: token.suffix })}
        >
          ••••{token.suffix}
        </span>
        <Badge variant={status === 'active' ? 'secondary' : 'outline'}>
          {t(`proxy.user-tokens.status-${status}`)}
        </Badge>
      </div>
      {token.description ? (
        <p className="text-muted-foreground text-xs wrap-anywhere">{token.description}</p>
      ) : null}
      <dl className="grid gap-x-6 gap-y-3 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t('proxy.user-tokens.last-used')}</dt>
          <dd className="mt-0.5">
            {token.lastUsedAt === null
              ? t('proxy.user-tokens.never')
              : date.format(token.lastUsedAt)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('proxy.user-tokens.expires')}</dt>
          <dd className="mt-0.5">
            {token.expiresAt === null ? t('proxy.user-tokens.never') : date.format(token.expiresAt)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('proxy.user-tokens.lifetime')}</dt>
          <dd className="mt-0.5 tabular-nums">
            {t('proxy.user-tokens.usage-line', {
              requests: number.format(usage.requests),
              tokens: number.format(usage.inputTokens + usage.outputTokens),
            })}
            {usage.incompleteRequests > 0 ? (
              <span className="text-muted-foreground ms-2">
                {t('proxy.user-tokens.incomplete', {
                  requests: number.format(usage.incompleteRequests),
                })}
              </span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('proxy.user-tokens.budget')}</dt>
          <dd className="mt-0.5 tabular-nums">
            {usage.budgetRemainingTokens === null
              ? t('proxy.user-tokens.unlimited')
              : t('proxy.user-tokens.budget-line', {
                  used: number.format(usage.budgetUsedTokens),
                  remaining: number.format(usage.budgetRemainingTokens),
                })}
            {usage.budgetResetsAt === null ? null : (
              <span className="text-muted-foreground block">
                {t('proxy.user-tokens.resets-at', { time: date.format(usage.budgetResetsAt) })}
              </span>
            )}
          </dd>
        </div>
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={onEdit}>
          {t('proxy.user-tokens.edit')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || (!token.enabled && !canIssue)}
          onClick={onToggle}
        >
          {t(token.enabled ? 'proxy.user-tokens.disable' : 'proxy.user-tokens.enable')}
        </Button>
        <Button size="sm" variant="outline" disabled={busy || !canIssue} onClick={onRotate}>
          {t('proxy.user-tokens.rotate')}
        </Button>
        <Button asChild size="sm" variant="ghost">
          <Link
            to="/traffic"
            search={{ view: 'requests', page: 0, search: '', tab: 'model', tokenId: token.id }}
          >
            {t('proxy.user-tokens.requests')}
          </Link>
        </Button>
      </div>
    </li>
  );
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
      void queryClient.invalidateQueries({ queryKey: tokenQueryKey });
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
    void run(async () => {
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
    <section
      aria-labelledby="gateway-user-tokens-heading"
      className="bg-card rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="gateway-user-tokens-heading" className="text-sm font-semibold">
            {t('proxy.user-tokens.title')}
          </h2>
          <p className="text-muted-foreground text-xs">{t('proxy.user-tokens.intro')}</p>
        </div>
        <Button
          size="sm"
          disabled={!hasGatewayKey || busy}
          onClick={() => {
            setErrorCode(null);
            setEditing({ kind: 'create' });
          }}
        >
          {t('proxy.user-tokens.create')}
        </Button>
      </div>
      {hasGatewayKey ? null : (
        <p className="text-muted-foreground mt-3 text-sm">
          {t('proxy.user-tokens.error-gateway-key-required')}
        </p>
      )}
      {errorCode ? (
        <p className="text-destructive mt-3 text-sm" role="alert">
          {t(`proxy.user-tokens.error-${errorCode}`)}
        </p>
      ) : null}
      {editing ? (
        <GatewayUserTokenForm
          key={editing.kind === 'edit' ? editing.token.id : editing.kind}
          initial={editing.kind === 'edit' ? editing.token : undefined}
          editing={editing.kind === 'edit'}
          busy={busy}
          modelOptions={modelOptions}
          onSave={save}
          onCancel={() => {
            setEditing(null);
            setErrorCode(null);
          }}
        />
      ) : null}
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
            onClick={() => void list.refetch()}
            disabled={list.isFetching}
          >
            {t('common.retry')}
          </Button>
        </div>
      ) : null}
      {list.data?.total === 0 ? (
        <p className="text-muted-foreground mt-3 text-sm">{t('proxy.user-tokens.empty')}</p>
      ) : null}
      {list.data?.rows.length ? (
        <ul className="divide-border mt-2 divide-y">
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
              onToggle={() =>
                void run(async () => {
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
                })
              }
              onRotate={() => {
                setErrorCode(null);
                setRotateTarget(token);
              }}
            />
          ))}
        </ul>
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
          if (!open && !busy) setRotateTarget(null);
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
                  void run(async () => {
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
          if (!open) setReveal(null);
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
              <Button variant="outline" onClick={() => void copy(reveal.secret)}>
                {t('proxy.user-tokens.copy-token')}
              </Button>
              <Button
                onClick={() =>
                  void copy(JSON.stringify({ baseUrl, apiKey: reveal.secret }, null, 2))
                }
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
