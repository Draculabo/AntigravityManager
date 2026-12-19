import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Copy, ExternalLink, Loader2 } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getLocalizedErrorMessage } from '@/shared/utils/errorMessages';
import { readFinalizedOperationDiagnostic } from '@/shared/observability/operationDiagnostic';
import { formatOperationDiagnostic } from '@/shared/observability/operationDiagnosticText';
import {
  cancelOAuthSession,
  copyOAuthSessionLink,
  openOAuthSession,
  prepareOAuthSession,
  submitOAuthSessionCallback,
  waitForOAuthSession,
} from '../actions/cloud';
import { useOAuthClients, useSetActiveOAuthClient } from '../hooks/useCloudAccounts';
import { readDesktopOAuthLoginErrorCode } from '../services/desktop-oauth-login.schema';

function loginFailureDescription(error: unknown, t: TFunction): string {
  const loginCode = readDesktopOAuthLoginErrorCode(error) ?? 'login-failed';
  const diagnostic = readFinalizedOperationDiagnostic(error);
  if (
    diagnostic &&
    (diagnostic.accountCommit === 'confirmed' ||
      diagnostic.accountCommit === 'uncertain' ||
      ![
        'duplicate-account',
        'authorization-denied',
        'login-active',
        'login-timeout',
        'login-cancelled',
        'invalid-manual-input',
      ].includes(loginCode))
  ) {
    return getLocalizedErrorMessage(error, t);
  }
  return t(`cloud.toast.addFailed.codes.${loginCode}`);
}

interface OAuthAttemptProps {
  clientKey: string;
  sessionQueueRef: RefObject<Promise<void>>;
  onAuthorized: (isCurrent: boolean) => void;
  onRestart: () => void;
}

type Attempt =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'ready'; sessionId: string }
  | { kind: 'failed'; error: unknown };

function OAuthAttempt({ clientKey, sessionQueueRef, onAuthorized, onRestart }: OAuthAttemptProps) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState<Attempt>({ kind: 'idle' });
  const [callback, setCallback] = useState('');
  const [action, setAction] = useState<'open' | 'copy' | 'submit'>();
  const [status, setStatus] = useState<'waiting' | 'copied'>();
  const [actionError, setActionError] = useState<string>();

  const owner = useRef<{ active: boolean; sessionId?: string }>({ active: true });

  useEffect(() => {
    const current = owner.current;
    current.active = true;
    return () => {
      current.active = false;
      const previousId = current.sessionId;
      if (previousId) {
        sessionQueueRef.current = sessionQueueRef.current
          .then(() => cancelOAuthSession(previousId))
          .catch(() => undefined);
      }
    };
  }, [sessionQueueRef]);

  async function startSession() {
    const current = owner.current;
    setAttempt({ kind: 'preparing' });
    // Keep listener creation and teardown ordered across tab and client changes.
    sessionQueueRef.current = sessionQueueRef.current.then(async () => {
      if (!current.active) {
        return;
      }
      try {
        const { sessionId } = await prepareOAuthSession(clientKey);
        if (!current.active) {
          await cancelOAuthSession(sessionId);
          return;
        }
        current.sessionId = sessionId;
        setAttempt({ kind: 'ready', sessionId });
        waitForOAuthSession(sessionId).then(
          () => onAuthorized(current.active),
          (error: unknown) => {
            if (current.active && current.sessionId === sessionId) {
              current.sessionId = undefined;
              setCallback('');
              setStatus(undefined);
              setActionError(undefined);
              setAttempt({ kind: 'failed', error });
            }
          },
        );
      } catch (error) {
        if (current.active) {
          setAttempt({ kind: 'failed', error });
        }
      }
    });
    await sessionQueueRef.current;
    return current.active ? current.sessionId : undefined;
  }

  async function runAction(next: 'open' | 'copy' | 'submit') {
    if (action || attempt.kind === 'preparing' || (next === 'submit' && attempt.kind !== 'ready')) {
      return;
    }
    setAction(next);
    setActionError(undefined);
    try {
      const sessionId = attempt.kind === 'ready' ? attempt.sessionId : await startSession();
      if (!sessionId) {
        return;
      }
      if (next === 'open') {
        await openOAuthSession(sessionId);
        setStatus('waiting');
      } else if (next === 'copy') {
        await copyOAuthSessionLink(sessionId);
        setStatus('copied');
      } else {
        await submitOAuthSessionCallback(sessionId, callback.trim());
        setCallback('');
        setStatus('waiting');
      }
    } catch (error) {
      setActionError(loginFailureDescription(error, t));
    } finally {
      setAction(undefined);
    }
  }

  function submitCallback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (callback.trim()) {
      runAction('submit');
    }
  }

  const expired =
    attempt.kind === 'failed' && readDesktopOAuthLoginErrorCode(attempt.error) === 'login-timeout';
  const diagnostic =
    attempt.kind === 'failed' ? readFinalizedOperationDiagnostic(attempt.error) : null;
  const failure = attempt.kind === 'failed' && (
    <>
      <p role="alert" className="text-destructive">
        {loginFailureDescription(attempt.error, t)}
      </p>
      {diagnostic && (
        <details className="min-w-0 border-t pt-3">
          <summary className="focus-visible:ring-ring cursor-pointer rounded-sm text-sm font-medium focus-visible:ring-2 focus-visible:outline-none">
            {t('action.details')}
          </summary>
          <pre className="bg-muted mt-2 max-h-40 overflow-auto rounded-md p-3 text-xs break-all whitespace-pre-wrap">
            {formatOperationDiagnostic(diagnostic)}
          </pre>
        </details>
      )}
    </>
  );
  if (attempt.kind === 'failed' && !expired) {
    return (
      <div className="grid gap-3">
        {failure}
        <Button type="button" variant="outline" className="justify-self-start" onClick={onRestart}>
          {t('cloud.add-flow.retry-authorization')}
        </Button>
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      {failure}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={attempt.kind === 'preparing' || Boolean(action)}
          onClick={() => {
            runAction('open');
          }}
        >
          {attempt.kind === 'preparing' || action === 'open' ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <ExternalLink aria-hidden="true" className="size-4" />
          )}
          {t('cloud.authDialog.openLogin')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={attempt.kind === 'preparing' || Boolean(action)}
          onClick={() => {
            runAction('copy');
          }}
        >
          <Copy aria-hidden="true" className="size-4" />
          {t('cloud.add-flow.copy-link')}
        </Button>
      </div>
      <p role="status" className="text-muted-foreground text-sm">
        {attempt.kind === 'preparing'
          ? t('cloud.add-flow.preparing-link')
          : status === 'copied'
            ? t('cloud.add-flow.link-copied')
            : status === 'waiting'
              ? t('cloud.authDialog.waiting-for-browser')
              : t('cloud.add-flow.browser-instructions')}
      </p>
      <details className="border-t pt-3">
        <summary className="focus-visible:ring-ring cursor-pointer rounded-sm font-medium focus-visible:ring-2 focus-visible:outline-none">
          {t('cloud.authDialog.manual-sign-in')}
        </summary>
        <form onSubmit={submitCallback} className="mt-3 grid gap-2">
          <Label htmlFor="add-account-callback">{t('cloud.add-flow.callback-label')}</Label>
          <div className="flex flex-wrap gap-2 sm:flex-nowrap">
            <Input
              id="add-account-callback"
              value={callback}
              disabled={attempt.kind !== 'ready' || Boolean(action)}
              onChange={(event) => {
                setCallback(event.target.value);
                setActionError(undefined);
              }}
              maxLength={2048}
              autoComplete="off"
              spellCheck={false}
              aria-describedby="add-account-callback-help"
              className="min-w-32 flex-1"
            />
            <Button
              type="submit"
              variant="outline"
              disabled={attempt.kind !== 'ready' || Boolean(action) || !callback.trim()}
            >
              {t('cloud.add-flow.submit-callback')}
            </Button>
          </div>
          <p id="add-account-callback-help" className="text-muted-foreground text-xs">
            {t('cloud.add-flow.callback-help')}
          </p>
        </form>
      </details>
      {actionError && (
        <p role="alert" className="text-destructive text-sm">
          {actionError}
        </p>
      )}
    </div>
  );
}

type OAuthPanelProps = Pick<OAuthAttemptProps, 'sessionQueueRef' | 'onAuthorized'>;

export function CloudAccountOAuthPanel({ sessionQueueRef, onAuthorized }: OAuthPanelProps) {
  const { t } = useTranslation();
  const { data: clients = [], isPending } = useOAuthClients();
  const setActiveClient = useSetActiveOAuthClient();
  const [attemptNumber, setAttemptNumber] = useState(0);
  const active = clients.find((client) => client.is_active)?.key ?? '';

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="oauth-client-select">{t('cloud.authDialog.oauthClient')}</Label>
        <Select
          value={active}
          disabled={isPending || setActiveClient.isPending || clients.length < 2}
          onValueChange={(clientKey) => setActiveClient.mutate({ clientKey })}
        >
          <SelectTrigger id="oauth-client-select">
            <SelectValue placeholder={t('cloud.authDialog.oauthClientPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {clients.map((client) => (
              <SelectItem key={client.key} value={client.key}>
                {client.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {setActiveClient.isError && (
          <p role="alert" className="text-destructive">
            {t('cloud.toast.updateSettingsFailed')}
          </p>
        )}
      </div>
      {isPending || setActiveClient.isPending ? (
        <p role="status" className="text-muted-foreground">
          {t('cloud.add-flow.preparing-link')}
        </p>
      ) : (
        <OAuthAttempt
          key={`${active}:${attemptNumber}`}
          clientKey={active}
          sessionQueueRef={sessionQueueRef}
          onAuthorized={onAuthorized}
          onRestart={() => setAttemptNumber((number) => number + 1)}
        />
      )}
    </div>
  );
}
