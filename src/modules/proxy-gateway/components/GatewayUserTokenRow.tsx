import { Link } from '@tanstack/react-router';
import { Ellipsis } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/shared/ui/utils';
import type { GatewayUserTokenSummary } from '../user-tokens/gateway-user-token.schema';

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

type TokenRowProps = {
  token: GatewayUserTokenSummary;
  now: number;
  canIssue: boolean;
  busy: boolean;
  onEdit(): void;
  onToggle(): void;
  onRotate(): void;
};

export function GatewayUserTokenRow({
  token,
  now,
  canIssue,
  busy,
  onEdit,
  onToggle,
  onRotate,
}: TokenRowProps) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });
  const dateTime = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const status = getTokenStatus(token, now);
  const { usage, tokenBudget } = token;

  return (
    <tr className="border-border/70 hover:bg-muted/35 border-t align-top text-sm">
      <th scope="row" className="px-4 py-3.5 text-start font-normal">
        <div className="text-foreground max-w-56 font-medium wrap-anywhere">{token.name}</div>
        <span
          className="text-muted-foreground mt-0.5 block font-mono text-xs"
          aria-label={t('proxy.user-tokens.ending', { suffix: token.suffix })}
        >
          ••••{token.suffix}
        </span>
        {token.description && (
          <p className="text-muted-foreground mt-1 max-w-56 text-xs wrap-anywhere">
            {token.description}
          </p>
        )}
      </th>
      <td className="px-4 py-3.5">
        <Badge
          variant={status === 'active' ? 'secondary' : 'outline'}
          className="gap-1.5 whitespace-nowrap"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 rounded-full',
              status === 'active'
                ? 'bg-success'
                : status === 'disabled'
                  ? 'bg-muted-foreground'
                  : 'bg-warning',
            )}
          />
          {t('proxy.user-tokens.status-' + status)}
        </Badge>
        <p className="text-muted-foreground mt-1.5 text-xs whitespace-nowrap">
          {token.expiresAt === null
            ? t('proxy.user-tokens.no-expiration')
            : t('proxy.user-tokens.expires-on', { date: date.format(token.expiresAt) })}
        </p>
      </td>
      <td className="px-4 py-3.5 tabular-nums">
        {tokenBudget && usage.budgetRemainingTokens !== null ? (
          <>
            <p className="font-medium whitespace-nowrap">
              {t('proxy.user-tokens.budget-available', {
                count: usage.budgetRemainingTokens,
                value: number.format(usage.budgetRemainingTokens),
              })}
            </p>
            <progress
              aria-label={t('proxy.user-tokens.budget-for', { name: token.name })}
              className={cn(
                '[&::-webkit-progress-bar]:bg-muted my-1 block h-1.5 w-full max-w-40 min-w-24 appearance-none overflow-hidden rounded-full',
                status === 'exhausted'
                  ? '[&::-webkit-progress-value]:bg-warning'
                  : '[&::-webkit-progress-value]:bg-primary',
              )}
              max={tokenBudget.limit}
              value={Math.min(usage.budgetUsedTokens, tokenBudget.limit)}
            />
            <p className="text-muted-foreground text-xs">
              {usage.budgetResetsAt === null
                ? t('proxy.user-tokens.total')
                : t('proxy.user-tokens.resets-at', { time: dateTime.format(usage.budgetResetsAt) })}
            </p>
          </>
        ) : (
          <p className="font-medium">{t('proxy.user-tokens.unlimited')}</p>
        )}
        <p className="text-muted-foreground mt-1 text-xs">
          {t('proxy.user-tokens.usage-line', {
            requests: number.format(usage.requests),
            tokens: number.format(usage.inputTokens + usage.outputTokens),
          })}
        </p>
        {usage.incompleteRequests > 0 && (
          <p className="text-muted-foreground mt-0.5 text-xs">
            {t('proxy.user-tokens.incomplete', {
              requests: number.format(usage.incompleteRequests),
            })}
          </p>
        )}
      </td>
      <td className="px-4 py-3.5">
        <p className="font-medium">
          {token.models
            ? t('proxy.user-tokens.model-count', { count: token.models.length })
            : t('proxy.user-tokens.all-models')}
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          {token.allowedCidrs.length
            ? t('proxy.user-tokens.network-count', { count: token.allowedCidrs.length })
            : t('proxy.user-tokens.gateway-network-policy')}
        </p>
        {token.requestsPerMinute !== null && (
          <p className="text-muted-foreground mt-0.5 text-xs tabular-nums">
            {t('proxy.user-tokens.rate-summary', { value: number.format(token.requestsPerMinute) })}
          </p>
        )}
      </td>
      <td className="text-muted-foreground px-4 py-3.5 text-xs">
        <span className="block whitespace-nowrap">
          {token.lastUsedAt === null
            ? t('proxy.user-tokens.never')
            : dateTime.format(token.lastUsedAt)}
        </span>
        <Link
          className="text-primary focus-visible:ring-ring mt-1 inline-block rounded-sm whitespace-nowrap underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
          to="/traffic"
          search={{ view: 'requests', page: 0, search: '', tab: 'model', tokenId: token.id }}
        >
          {t('proxy.user-tokens.requests')}
        </Link>
      </td>
      <td className="py-3.5 ps-1 pe-3 text-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={busy}
              aria-label={t('proxy.user-tokens.actions-for', { name: token.name })}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>{t('proxy.user-tokens.edit')}</DropdownMenuItem>
            <DropdownMenuItem disabled={!token.enabled && !canIssue} onSelect={onToggle}>
              {t(token.enabled ? 'proxy.user-tokens.disable' : 'proxy.user-tokens.enable')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!canIssue} onSelect={onRotate}>
              {t('proxy.user-tokens.rotate')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}
