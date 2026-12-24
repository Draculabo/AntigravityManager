import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ipc } from '@/ipc/manager';
import type { GatewayUserTokenFilterOption } from '../../user-tokens/gateway-user-token-owner.schema';
import { GATEWAY_USER_TOKEN_PREFIX } from '../../user-tokens/gateway-user-token.schema';

function readExactToken(value: string): string | undefined {
  const token = value.trim();
  if (
    token.startsWith(GATEWAY_USER_TOKEN_PREFIX) &&
    /^[A-Za-z0-9_-]{43}$/u.test(token.slice(GATEWAY_USER_TOKEN_PREFIX.length))
  ) {
    return token;
  }
}

export function TrafficUserTokenFilter({
  tokenId,
  onApply,
}: {
  tokenId?: string;
  onApply: (value?: string) => void;
}) {
  const { t } = useTranslation();
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const options = useQuery({
    queryKey: ['gateway-user-tokens', 'filter-options'],
    queryFn: ({ signal }) =>
      ipc.client.gateway.userTokens.filterOptions({ kind: 'list' }, { signal }),
    enabled: open || Boolean(tokenId),
  });
  const selected = options.data?.find((option) => option.id === tokenId);
  const title =
    selected?.name ??
    (tokenId && options.isSuccess
      ? t('proxy.user-tokens.filter-unavailable', { id: tokenId.slice(0, 8) })
      : t('proxy.user-tokens.filter-title'));

  function close() {
    if (details.current) {
      details.current.open = false;
    }
    setOpen(false);
    summary.current?.focus();
  }

  function apply(id?: string) {
    close();
    onApply(id);
  }

  return (
    <div className="flex max-w-full items-center gap-1">
      <details
        className="group relative"
        ref={details}
        onToggle={(event) => setOpen(event.currentTarget.open)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && event.currentTarget.open) {
            event.preventDefault();
            close();
          }
        }}
      >
        <summary
          ref={summary}
          title={title}
          className="bg-card border-border hover:bg-muted/50 focus-visible:ring-ring text-foreground flex h-8 max-w-64 cursor-pointer list-none items-center gap-1.5 rounded-md border px-2.5 text-xs focus-visible:ring-2 focus-visible:outline-none"
        >
          <span className="truncate">{title}</span>
          <ChevronDown className="size-3 shrink-0 group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="bg-popover border-border absolute start-0 z-20 mt-1 max-h-[65dvh] w-72 max-w-[calc(100vw-3rem)] overflow-y-auto rounded-xl border p-3 shadow-md">
          {open && (
            <TokenChoices
              options={options.data}
              loadFailed={options.isError}
              tokenId={tokenId}
              onApply={apply}
            />
          )}
        </div>
      </details>
      {tokenId && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t('proxy.user-tokens.filter-clear')}
          onClick={() => apply()}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

function TokenChoices({
  options,
  loadFailed,
  tokenId,
  onApply,
}: {
  options: GatewayUserTokenFilterOption[] | undefined;
  loadFailed: boolean;
  tokenId?: string;
  onApply: (value?: string) => void;
}) {
  const { t } = useTranslation();
  const exactLookup = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState('');
  const [lookup, setLookup] = useState<'pending' | 'no-match' | 'failed' | null>(null);
  const search = draft.trim().toLocaleLowerCase();
  const suffix = search.replace(/^[•…*.]+/u, '');
  const matches = options?.filter(
    (option) =>
      option.name.toLocaleLowerCase().includes(search) ||
      (suffix && option.suffix.toLocaleLowerCase().includes(suffix)),
  );

  async function findExact(input: HTMLInputElement, token: string) {
    exactLookup.current?.abort();
    const controller = new AbortController();
    exactLookup.current = controller;
    const { signal } = controller;
    input.value = '';
    setDraft('');
    setLookup('pending');
    try {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const digest = Array.from(new Uint8Array(hash), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      if (signal.aborted || !input.closest('details')?.open) {
        return;
      }
      const [match] = await ipc.client.gateway.userTokens.filterOptions(
        { kind: 'digest', digest },
        { signal },
      );
      if (!signal.aborted && input.closest('details')?.open) {
        setLookup(match ? null : 'no-match');
        if (match) {
          onApply(match.id);
        }
      }
    } catch {
      if (!signal.aborted && input.closest('details')?.open) {
        setLookup('failed');
      }
    }
  }

  return (
    <div className="grid gap-2">
      <Input
        type="search"
        className="h-8 text-xs"
        value={draft}
        onChange={(event) => {
          const input = event.currentTarget;
          const token = readExactToken(input.value);
          if (token) {
            findExact(input, token);
            return;
          }
          exactLookup.current?.abort();
          setLookup(null);
          setDraft(input.value);
        }}
        onPaste={(event) => {
          const token = readExactToken(event.clipboardData.getData('text/plain'));
          if (token) {
            event.preventDefault();
            findExact(event.currentTarget, token);
          }
        }}
        maxLength={80}
        autoFocus
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-label={t('proxy.user-tokens.filter-search')}
        placeholder={t('proxy.user-tokens.filter-search')}
      />
      {lookup && (
        <p className="text-muted-foreground px-2 py-1" role="status">
          {t(`proxy.user-tokens.filter-${lookup}`)}
        </p>
      )}
      {!lookup && (
        <div className="grid max-h-48 gap-0.5 overflow-auto">
          {!search && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="justify-start"
              aria-pressed={!tokenId}
              onClick={() => onApply()}
            >
              {t('proxy.user-tokens.filter-all')}
            </Button>
          )}
          {matches?.map((option) => (
            <Button
              key={option.id}
              type="button"
              variant={option.id === tokenId ? 'secondary' : 'ghost'}
              size="sm"
              className="w-full min-w-0 justify-between"
              aria-pressed={option.id === tokenId}
              title={option.name}
              onClick={() => onApply(option.id)}
            >
              <span className="min-w-0 truncate">{option.name}</span>
              <span className="text-muted-foreground shrink-0 font-mono">••••{option.suffix}</span>
            </Button>
          ))}
          {(loadFailed || !options || !matches?.length) && (
            <p className="text-muted-foreground px-2 py-1" role="status">
              {loadFailed
                ? t('proxy.user-tokens.list-failed')
                : options
                  ? t('proxy.user-tokens.filter-empty')
                  : t('proxy.user-tokens.filter-loading')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
