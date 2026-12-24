import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/components/ui/use-toast';
import {
  openAccountValidationLink,
  refreshAccountQuota,
} from '@/modules/cloud-account/actions/cloud';
import { readAccountValidationLinkErrorCode } from '@/modules/cloud-account/services/account-validation-link.schema';
import { QUERY_KEYS } from './useCloudAccounts';
import type { AccountValidationRecheckEvent } from '@/types';

export function useOpenAccountValidationLink() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [isPending, setPending] = useState(false);
  const [isChecking, setChecking] = useState(false);
  const sessionRef = useRef<{
    accountId: string;
    dispose: () => void;
  } | null>(null);

  useEffect(() => {
    return () => {
      const session = sessionRef.current;
      if (!session) {
        return;
      }
      session.dispose();
      sessionRef.current = null;
    };
  }, []);

  function clearSession(): void {
    const session = sessionRef.current;
    if (!session) {
      return;
    }
    session.dispose();
    sessionRef.current = null;
  }

  function watchValidationReturn(accountId: string): void {
    clearSession();
    const onRecheck = (event: AccountValidationRecheckEvent) => {
      const activeSession = sessionRef.current;
      if (!activeSession || activeSession.accountId !== event.accountId) {
        return;
      }
      if (event.status === 'checking') {
        setChecking(true);
        return;
      }
      clearSession();
      setChecking(false);
      if (event.status === 'success') {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.cloudAccounts });
        toast({
          title: t('cloud.card.client-verification.recheckConfirmed'),
          variant: 'success',
        });
      } else {
        toast({
          title: t('cloud.card.client-verification.recheckFailed'),
          variant: 'destructive',
        });
      }
    };
    if (typeof window.electron.onAccountValidationRecheck === 'function') {
      const unsubscribe = window.electron.onAccountValidationRecheck(onRecheck);
      sessionRef.current = { accountId, dispose: unsubscribe };
      return;
    }

    let leftWindow = false;
    const blurHandler = () => {
      leftWindow = true;
    };
    const focusHandler = () => {
      if (!leftWindow || sessionRef.current?.accountId !== accountId) {
        return;
      }
      clearSession();
      setChecking(true);
      refreshAccountQuota({ accountId })
        .then(() => {
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.cloudAccounts });
          toast({
            title: t('cloud.card.client-verification.recheckConfirmed'),
            variant: 'success',
          });
        })
        .catch((error: unknown) => {
          toast({
            error,
            title: t('cloud.card.client-verification.recheckFailed'),
            variant: 'destructive',
          });
        })
        .finally(() => setChecking(false));
    };
    window.addEventListener('blur', blurHandler);
    window.addEventListener('focus', focusHandler);
    sessionRef.current = {
      accountId,
      dispose: () => {
        window.removeEventListener('blur', blurHandler);
        window.removeEventListener('focus', focusHandler);
      },
    };
  }

  async function open(
    accountId: string,
    action: 'open' | 'copy' = 'open',
    scope: 'client' | 'proxy' = 'proxy',
  ): Promise<void> {
    if (isPending || isChecking) {
      return;
    }
    setPending(true);
    if (action === 'open') {
      watchValidationReturn(accountId);
    }
    try {
      await openAccountValidationLink({ accountId, action, scope });
      if (action === 'copy') {
        toast({ title: t('cloud.card.client-verification.copied'), variant: 'success' });
      }
    } catch (error) {
      if (action === 'open') {
        clearSession();
      }
      const validationCode = readAccountValidationLinkErrorCode(error) ?? 'validation-link-failed';
      toast({
        error,
        title: t('cloud.toast.validationLinkFailed.title'),
        description: t(`cloud.toast.validationLinkFailed.codes.${validationCode}`),
        variant: 'destructive',
      });
    } finally {
      setPending(false);
    }
  }

  return {
    open,
    isPending: isPending || isChecking,
    isRechecking: isChecking,
  };
}
