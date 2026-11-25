import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  gatewayUserTokenSettingsSchema,
  type GatewayUserTokenSettings,
} from '../user-tokens/gateway-user-token.schema';
import type { ProxyExampleModel } from './proxy-example-models';

const newTokenSettings: GatewayUserTokenSettings = {
  name: '',
  description: '',
  enabled: true,
  expiresAt: null,
  models: null,
  allowedCidrs: [],
  requestsPerMinute: null,
  tokenBudget: null,
};

function toLocalDateInput(timestamp: number | null): string {
  if (timestamp === null) {
    return '';
  }
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function readEntries(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[,\n]/u)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

type ValidationField = 'name' | 'details' | 'models' | 'ip' | 'limits' | 'expiry';

export function GatewayUserTokenForm({
  initial = newTokenSettings,
  editing,
  modelOptions,
  busy,
  onSave,
  onCancel,
}: {
  initial?: GatewayUserTokenSettings;
  editing: boolean;
  modelOptions: readonly ProxyExampleModel[];
  busy: boolean;
  onSave(settings: GatewayUserTokenSettings): void;
  onCancel(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [form, setForm] = useState(() => ({
    name: initial.name,
    description: initial.description,
    expiry: toLocalDateInput(initial.expiresAt),
    models: initial.models?.join('\n') ?? '',
    ip: initial.allowedCidrs.join('\n'),
    rpm: initial.requestsPerMinute?.toString() ?? '',
    budget: initial.tokenBudget?.limit.toString() ?? '',
    mode: initial.tokenBudget?.kind ?? 'unlimited',
  }));
  const [invalid, setInvalid] = useState<ValidationField | null>(null);

  function setField<K extends keyof typeof form>(field: K, value: (typeof form)[K]): void {
    setForm((previous) => ({ ...previous, [field]: value }));
    setInvalid(null);
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const models = readEntries(form.models);
    const expiresAt = form.expiry ? new Date(form.expiry).getTime() : null;
    if (
      expiresAt !== null &&
      expiresAt <= Date.now() &&
      form.expiry !== toLocalDateInput(initial.expiresAt)
    ) {
      setInvalid('expiry');
      return;
    }
    const parsed = gatewayUserTokenSettingsSchema.safeParse({
      name: form.name.trim(),
      description: form.description.trim(),
      enabled: initial.enabled,
      expiresAt:
        form.expiry === toLocalDateInput(initial.expiresAt) ? initial.expiresAt : expiresAt,
      models: models.length ? models : null,
      allowedCidrs: readEntries(form.ip),
      requestsPerMinute: form.rpm ? Number(form.rpm) : null,
      tokenBudget:
        form.mode === 'unlimited' ? null : { kind: form.mode, limit: Number(form.budget) },
    });
    if (!parsed.success) {
      switch (parsed.error.issues[0]?.path[0]) {
        case 'name':
          setInvalid('name');
          break;
        case 'models':
          setInvalid('models');
          break;
        case 'allowedCidrs':
          setInvalid('ip');
          break;
        case 'expiresAt':
          setInvalid('expiry');
          break;
        case 'requestsPerMinute':
        case 'tokenBudget':
          setInvalid('limits');
          break;
        default:
          setInvalid('details');
      }
      return;
    }
    onSave(parsed.data);
  }

  const fieldId = (field: string) => `${id}-${field}`;
  const errorId = fieldId('error');
  const errorKeys = {
    name: 'proxy.user-tokens.invalid-name',
    details: 'proxy.user-tokens.invalid-input',
    models: 'proxy.user-tokens.invalid-models',
    ip: 'proxy.user-tokens.invalid-ip',
    limits: 'proxy.user-tokens.invalid-limits',
    expiry: 'proxy.user-tokens.invalid-expiry',
  } as const;

  return (
    <form className="mt-4 border-y py-4" aria-labelledby={fieldId('title')} onSubmit={submit}>
      <h3 id={fieldId('title')} className="mb-3 text-sm font-semibold">
        {t(editing ? 'proxy.user-tokens.edit-title' : 'proxy.user-tokens.create-title')}
      </h3>
      <fieldset disabled={busy} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={fieldId('name')}>{t('proxy.user-tokens.name')}</Label>
            <Input
              id={fieldId('name')}
              value={form.name}
              maxLength={80}
              required
              aria-invalid={invalid === 'name'}
              aria-describedby={invalid === 'name' ? errorId : undefined}
              onChange={(event) => setField('name', event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={fieldId('expiry')}>{t('proxy.user-tokens.expires')}</Label>
            <Input
              id={fieldId('expiry')}
              type="datetime-local"
              value={form.expiry}
              aria-invalid={invalid === 'expiry'}
              aria-describedby={invalid === 'expiry' ? errorId : fieldId('expiry-help')}
              onChange={(event) => setField('expiry', event.target.value)}
            />
            <p id={fieldId('expiry-help')} className="text-muted-foreground text-xs">
              {t('proxy.user-tokens.expiry-help')}
            </p>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={fieldId('description')}>{t('proxy.user-tokens.description')}</Label>
          <Input
            id={fieldId('description')}
            value={form.description}
            maxLength={200}
            onChange={(event) => setField('description', event.target.value)}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={fieldId('models')}>{t('proxy.user-tokens.models')}</Label>
            <Textarea
              id={fieldId('models')}
              value={form.models}
              spellCheck={false}
              aria-invalid={invalid === 'models'}
              aria-describedby={invalid === 'models' ? errorId : fieldId('models-help')}
              onChange={(event) => setField('models', event.target.value)}
            />
            <p id={fieldId('models-help')} className="text-muted-foreground text-xs">
              {t('proxy.user-tokens.models-help')}
            </p>
            {modelOptions.length ? (
              <Select
                value=""
                onValueChange={(value) => {
                  setField('models', [...new Set([...readEntries(form.models), value])].join('\n'));
                }}
                disabled={busy}
              >
                <SelectTrigger aria-label={t('proxy.user-tokens.add-model')} className="w-full">
                  <SelectValue placeholder={t('proxy.user-tokens.add-model')} />
                </SelectTrigger>
                <SelectContent>
                  {modelOptions.map((model) => (
                    <SelectItem key={model.id} value={model.id}>
                      {model.id === model.name ? model.id : `${model.name} · ${model.id}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={fieldId('ip')}>{t('proxy.user-tokens.ip')}</Label>
            <Textarea
              id={fieldId('ip')}
              value={form.ip}
              spellCheck={false}
              aria-invalid={invalid === 'ip'}
              aria-describedby={invalid === 'ip' ? errorId : fieldId('ip-help')}
              onChange={(event) => setField('ip', event.target.value)}
            />
            <p id={fieldId('ip-help')} className="text-muted-foreground text-xs">
              {t('proxy.user-tokens.ip-help')}
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor={fieldId('rpm')}>{t('proxy.user-tokens.rpm')}</Label>
            <Input
              id={fieldId('rpm')}
              type="number"
              min={1}
              step={1}
              value={form.rpm}
              placeholder={t('proxy.user-tokens.unlimited')}
              aria-invalid={invalid === 'limits'}
              aria-describedby={invalid === 'limits' ? errorId : undefined}
              onChange={(event) => setField('rpm', event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={fieldId('mode')}>{t('proxy.user-tokens.budget-period')}</Label>
            <Select
              value={form.mode}
              disabled={busy}
              onValueChange={(value) => {
                if (value === 'unlimited' || value === 'daily' || value === 'total') {
                  setField('mode', value);
                }
              }}
            >
              <SelectTrigger id={fieldId('mode')} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unlimited">{t('proxy.user-tokens.unlimited')}</SelectItem>
                <SelectItem value="daily">{t('proxy.user-tokens.daily')}</SelectItem>
                <SelectItem value="total">{t('proxy.user-tokens.total')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {form.mode !== 'unlimited' ? (
            <div className="space-y-1.5">
              <Label htmlFor={fieldId('budget')}>{t('proxy.user-tokens.token-limit')}</Label>
              <Input
                id={fieldId('budget')}
                type="number"
                min={1}
                step={1}
                required
                value={form.budget}
                aria-invalid={invalid === 'limits'}
                aria-describedby={invalid === 'limits' ? errorId : undefined}
                onChange={(event) => setField('budget', event.target.value)}
              />
            </div>
          ) : null}
        </div>
        {invalid ? (
          <p id={errorId} role="alert" className="text-destructive text-sm">
            {t(errorKeys[invalid])}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button type="submit">
            {t(editing ? 'proxy.user-tokens.save' : 'proxy.user-tokens.create')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
