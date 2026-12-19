import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, ExternalLink, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import { useCloudAccounts } from '../hooks/useCloudAccounts';
import { useOpenAccountValidationLink } from '../hooks/useOpenAccountValidationLink';

const key = 'cloud.card.client-verification';

export function CopyVerificationLink({
  accountId,
  scope = 'proxy',
}: {
  accountId: string;
  scope?: 'client' | 'proxy';
}) {
  const { t } = useTranslation();
  const link = useOpenAccountValidationLink();
  const label = t(`${key}.copy`);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      title={label}
      aria-label={label}
      disabled={link.isPending}
      onClick={() => link.open(accountId, 'copy', scope)}
    >
      <Copy aria-hidden="true" />
    </Button>
  );
}

export function ClientVerification({
  accountId,
  hasLink,
}: {
  accountId: string;
  hasLink: boolean;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const link = useOpenAccountValidationLink();
  const { refetch } = useCloudAccounts();
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const label = t(`${key}.title`);

  return (
    <Dialog onOpenChange={() => setMessage('')}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="text-destructive h-6 gap-1 px-2 text-xs"
        >
          <ShieldAlert aria-hidden="true" />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{t(`${key}.details`)}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          {hasLink ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={link.isPending}
                onClick={() => link.open(accountId, 'open', 'client')}
              >
                <ExternalLink aria-hidden="true" />
                {t('cloud.card.completeValidation')}
              </Button>
              <CopyVerificationLink accountId={accountId} scope="client" />
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => window.open('https://antigravity.google/docs/faq/', '_blank')}
            >
              <ExternalLink aria-hidden="true" />
              {t(`${key}.help`)}
            </Button>
          )}
        </div>
        <p role="status" className="text-muted-foreground text-sm empty:hidden">
          {message}
        </p>
        <DialogFooter>
          <Button
            type="button"
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              try {
                const result = await refetch();
                const account = result.data?.find((entry) => entry.id === accountId);
                if (result.isError || !account) {
                  setMessage(t(`${key}.failed`));
                } else if (account.client_verification) {
                  setMessage(t(`${key}.pending`));
                } else {
                  toast({ title: t(`${key}.confirmed`), variant: 'success' });
                }
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking ? t(`${key}.checking`) : t(`${key}.check`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
