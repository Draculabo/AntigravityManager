import { useState } from 'react';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { ipc } from '@/ipc/manager';
import type { ServiceConfigWriteResult } from '@/modules/config/service-config.schema';

export function GatewayApiKeySettings({
  configured,
  onKeyChanged,
}: {
  configured: boolean;
  onKeyChanged(result: ServiceConfigWriteResult): Promise<void>;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function revealKey(copy: boolean) {
    setBusy(true);
    try {
      const { value } = await ipc.client.config.service.revealSecret({ name: 'api-key' });
      if (copy) {
        await navigator.clipboard.writeText(value);
        toast({ title: t('proxy.copied') });
      } else {
        setRevealedKey(value);
      }
    } catch (error) {
      toast({ error, title: t('settings.service-unavailable'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  async function generateKey() {
    setBusy(true);
    try {
      const result = await ipc.client.config.service.generateKey();
      setRevealedKey(null);
      await onKeyChanged(result);
      setConfirm(false);
      if (result.state === 'partial-failure') {
        toast({ title: t('settings.service-apply-failed'), variant: 'destructive' });
      } else if (result.state === 'restart-required') {
        toast({ title: t('settings.service-restart-required') });
      }
    } catch (error) {
      toast({ error, title: t('settings.service-unavailable'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  const keyVisibilityLabel = t(
    revealedKey === null ? 'proxy.config.show_key' : 'proxy.config.hide_key',
  );

  return (
    <Card className="gap-0 shadow-none">
      <CardHeader className="px-4 pt-4 pb-3">
        <CardTitle>
          <label htmlFor="gateway-api-key">{t('proxy.config.api_key')}</label>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-2 px-4 pb-4">
        <div className="relative min-w-40 flex-1">
          <Input
            id="gateway-api-key"
            value={configured ? (revealedKey ?? '********') : ''}
            placeholder={t('proxy.workspace.key-not-configured')}
            readOnly
            type={configured && revealedKey !== null ? 'text' : 'password'}
            className="pe-10 font-mono"
          />
          {configured && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute inset-y-0 end-0"
              disabled={busy}
              aria-label={keyVisibilityLabel}
              title={keyVisibilityLabel}
              onClick={() => {
                if (revealedKey === null) {
                  revealKey(false);
                } else {
                  setRevealedKey(null);
                }
              }}
            >
              {revealedKey === null ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            </Button>
          )}
        </div>
        {configured && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => revealKey(true)}>
            <Copy aria-hidden="true" />
            {t('proxy.copy')}
          </Button>
        )}
        <Button
          type="button"
          variant={configured ? 'outline' : 'default'}
          disabled={busy}
          onClick={() => {
            if (configured) {
              setConfirm(true);
            } else {
              generateKey();
            }
          }}
        >
          {t(configured ? 'proxy.regenerate' : 'proxy.workspace.generate-key')}
        </Button>
      </CardContent>
      <Dialog
        open={confirm}
        onOpenChange={(open) => {
          if (!busy) {
            setConfirm(open);
          }
        }}
      >
        <DialogContent closeDisabled={busy}>
          <DialogHeader>
            <DialogTitle>{t('proxy.regenerateConfirm.title')}</DialogTitle>
            <DialogDescription>{t('proxy.regenerateConfirm.description')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
              {t('proxy.regenerateConfirm.cancel')}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={generateKey}>
              {t('proxy.regenerateConfirm.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
