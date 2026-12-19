import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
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
import { GatewayUserTokenModelPicker, tokenModelSummary } from './GatewayUserTokenModelPicker';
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

function modelRuleChanges(allowText: string, denyText: string, hadRules: boolean) {
  const allow = readEntries(allowText);
  const deny = readEntries(denyText);
  if (allow.length || deny.length) {
    return { modelRules: { allow, deny } };
  }
  return hadRules ? { modelRules: null } : {};
}

function readLimit(value: string): number | null {
  const input = value.trim();
  if (!input) {
    return null;
  }
  return /^[0-9]+$/u.test(input) ? Number(input) : Number.NaN;
}

type Policy = 'details' | 'models' | 'ip' | 'limits';
type ValidationField = 'name' | 'description' | 'models' | 'ip' | 'rpm' | 'budget' | 'expiry';
type Expiry = 'none' | 'week' | 'month' | 'custom';
const expiryChoices = ['none', 'week', 'month', 'custom'] as const;

function PolicySection({
  id,
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  summary: string;
  open: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  return (
    <div>
      <Button
        id={`${id}-trigger`}
        type="button"
        variant="ghost"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-summary`}
        aria-expanded={open}
        aria-controls={id}
        className="group grid h-auto min-h-11 w-full grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_auto] gap-2 rounded-none px-3 py-2.5 text-start focus-visible:-outline-offset-2"
        onClick={onToggle}
      >
        <span id={`${id}-title`} className="font-medium whitespace-normal">
          {title}
        </span>
        <span
          id={`${id}-summary`}
          className="text-muted-foreground truncate text-end text-xs font-normal"
          title={summary}
        >
          {summary}
        </span>
        <ChevronRight aria-hidden="true" className="size-3.5 group-aria-expanded:rotate-90" />
      </Button>
      <div id={id} role="region" aria-labelledby={`${id}-trigger`} hidden={!open}>
        {open && <div className="space-y-4 px-3 pt-1 pb-4">{children}</div>}
      </div>
    </div>
  );
}

export function GatewayUserTokenForm({
  initial = newTokenSettings,
  editing,
  modelOptions,
  busy,
  errorMessage,
  onSave,
  onCancel,
}: {
  initial?: GatewayUserTokenSettings;
  editing: boolean;
  modelOptions: readonly ProxyExampleModel[];
  busy: boolean;
  errorMessage?: string;
  onSave(settings: GatewayUserTokenSettings): void;
  onCancel(): void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [form, setForm] = useState(() => ({
    name: initial.name,
    description: initial.description,
    expiry: toLocalDateInput(initial.expiresAt),
    models: initial.models ?? [],
    allow: initial.modelRules?.allow.join(', ') ?? '',
    deny: initial.modelRules?.deny.join(', ') ?? '',
    ip: initial.allowedCidrs.join('\n'),
    rpm: initial.requestsPerMinute?.toString() ?? '',
    budget: initial.tokenBudget?.limit.toString() ?? '',
    mode: initial.tokenBudget?.kind ?? 'unlimited',
  }));
  const [expiryChoice, setExpiryChoice] = useState<Expiry>(
    initial.expiresAt === null ? 'none' : 'custom',
  );
  const [invalid, setInvalid] = useState<ValidationField | null>(null);
  const [panel, setPanel] = useState<Policy | null>(null);

  function setField<K extends keyof typeof form>(field: K, value: (typeof form)[K]): void {
    setForm((previous) => ({ ...previous, [field]: value }));
    setInvalid(null);
  }

  function changeExpiry(choice: Expiry) {
    setExpiryChoice(choice);
    if (choice === 'none') {
      setField('expiry', '');
    } else if (choice === 'week' || choice === 'month') {
      const date = new Date();
      date.setDate(date.getDate() + (choice === 'week' ? 7 : 30));
      setField('expiry', toLocalDateInput(date.getTime()));
    }
  }

  function fail(field: ValidationField, policy: Policy | null) {
    setInvalid(field);
    setPanel(policy);
  }

  function submit(now: number): void {
    const expiresAt = form.expiry ? new Date(form.expiry).getTime() : null;
    if (
      (expiryChoice === 'custom' && expiresAt === null) ||
      (expiresAt !== null &&
        expiresAt <= now &&
        form.expiry !== toLocalDateInput(initial.expiresAt))
    ) {
      fail('expiry', 'details');
      return;
    }
    const parsed = gatewayUserTokenSettingsSchema.safeParse({
      name: form.name.trim(),
      description: form.description.trim(),
      enabled: initial.enabled,
      expiresAt:
        form.expiry === toLocalDateInput(initial.expiresAt) ? initial.expiresAt : expiresAt,
      models: form.models.length ? form.models : null,
      ...modelRuleChanges(form.allow, form.deny, Boolean(initial.modelRules)),
      allowedCidrs: readEntries(form.ip),
      requestsPerMinute: rpm,
      tokenBudget: form.mode === 'unlimited' ? null : { kind: form.mode, limit: budget },
    });
    if (!parsed.success) {
      switch (parsed.error.issues[0]?.path[0]) {
        case 'name':
          fail('name', null);
          break;
        case 'modelRules':
        case 'models':
          fail('models', 'models');
          break;
        case 'allowedCidrs':
          fail('ip', 'ip');
          break;
        case 'expiresAt':
          fail('expiry', 'details');
          break;
        case 'requestsPerMinute':
          fail('rpm', 'limits');
          break;
        case 'tokenBudget':
          fail('budget', 'limits');
          break;
        default:
          fail('description', 'details');
      }
      return;
    }
    onSave(parsed.data);
  }

  function fieldId(field: string) {
    return `${id}-${field}`;
  }
  const errorKeys = {
    name: 'proxy.user-tokens.invalid-name',
    description: 'proxy.user-tokens.invalid-input',
    models: 'proxy.user-tokens.invalid-models',
    ip: 'proxy.user-tokens.invalid-ip',
    rpm: 'proxy.user-tokens.invalid-limits',
    budget: 'proxy.user-tokens.invalid-limits',
    expiry: 'proxy.user-tokens.invalid-expiry',
  } as const;

  function error(field: ValidationField) {
    if (field === invalid) {
      return (
        <p id={fieldId(`${field}-error`)} role="alert" className="text-destructive text-xs">
          {t(errorKeys[field])}
        </p>
      );
    }
  }

  function validation(field: ValidationField, help?: string) {
    return {
      'aria-invalid': field === invalid || undefined,
      'aria-describedby': field === invalid ? fieldId(`${field}-error`) : help,
    };
  }

  function disclosure(key: Policy) {
    return {
      id: fieldId(key),
      open: panel === key,
      onToggle: () => setPanel(panel === key ? null : key),
    };
  }

  const locale = i18n.language;
  const expiryDate = Date.parse(form.expiry);
  const expirySummary =
    expiryChoice === 'none'
      ? t('proxy.user-tokens.expiry-none')
      : Number.isNaN(expiryDate)
        ? t('proxy.user-tokens.expiry-custom')
        : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
            expiryDate,
          );
  const modelCount = form.models.length;
  const ipCount = readEntries(form.ip).length;
  const rpm = readLimit(form.rpm);
  const budget = readLimit(form.budget);
  const rateSummary =
    rpm && Number.isSafeInteger(rpm)
      ? t('proxy.user-tokens.rate-summary', { value: new Intl.NumberFormat(locale).format(rpm) })
      : '';
  const budgetSummary =
    form.mode !== 'unlimited' && budget && Number.isSafeInteger(budget)
      ? t('proxy.user-tokens.budget-summary', {
          value: new Intl.NumberFormat(locale).format(budget),
          period: t(`proxy.user-tokens.${form.mode}`),
        })
      : '';

  return (
    <form
      aria-label={t(editing ? 'proxy.user-tokens.edit-title' : 'proxy.user-tokens.create-title')}
      aria-busy={busy}
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit(Date.now());
      }}
    >
      <div className="min-h-0 flex-auto overflow-y-auto">
        <fieldset disabled={busy} className="min-w-0 space-y-5 px-5 pb-5 sm:px-6">
          <div className="space-y-1.5">
            <Label htmlFor={fieldId('name')}>{t('proxy.user-tokens.name')}</Label>
            <Input
              id={fieldId('name')}
              value={form.name}
              placeholder={t('proxy.user-tokens.name-placeholder')}
              maxLength={80}
              required
              {...validation('name')}
              onChange={(event) => setField('name', event.target.value)}
            />
            {error('name')}
          </div>

          <div className="space-y-2">
            <h3 className="text-muted-foreground text-xs font-medium">
              {t('proxy.user-tokens.optional-settings')}
            </h3>
            <div className="divide-border divide-y overflow-hidden rounded-lg border">
              <PolicySection
                {...disclosure('details')}
                title={t('proxy.user-tokens.expiry-and-notes')}
                summary={expirySummary}
              >
                <div className="space-y-2">
                  <Label id={fieldId('expiry-label')}>{t('proxy.user-tokens.expires')}</Label>
                  <div
                    role="group"
                    aria-labelledby={fieldId('expiry-label')}
                    className="flex flex-wrap gap-1.5"
                  >
                    {expiryChoices.map((choice) => (
                      <Button
                        key={choice}
                        type="button"
                        variant="outline"
                        size="xs"
                        aria-pressed={expiryChoice === choice}
                        onClick={() => changeExpiry(choice)}
                      >
                        {t('proxy.user-tokens.expiry-' + choice)}
                      </Button>
                    ))}
                  </div>
                  {expiryChoice === 'custom' && (
                    <Input
                      id={fieldId('expiry')}
                      type="datetime-local"
                      aria-label={t('proxy.user-tokens.expires')}
                      value={form.expiry}
                      {...validation('expiry')}
                      onChange={(event) => setField('expiry', event.target.value)}
                    />
                  )}
                  {error('expiry')}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={fieldId('description')}>
                    {t('proxy.user-tokens.description')}
                  </Label>
                  <Input
                    id={fieldId('description')}
                    value={form.description}
                    maxLength={200}
                    {...validation('description')}
                    onChange={(event) => setField('description', event.target.value)}
                  />
                  {error('description')}
                </div>
              </PolicySection>

              <PolicySection
                {...disclosure('models')}
                title={t('proxy.user-tokens.models')}
                summary={tokenModelSummary(
                  t,
                  Boolean(form.allow.trim() || form.deny.trim()),
                  modelCount || undefined,
                )}
              >
                <GatewayUserTokenModelPicker
                  options={modelOptions}
                  models={form.models}
                  busy={busy}
                  validation={validation('models')}
                  onAdd={(model) => setField('models', [...new Set([...form.models, model])])}
                  onRemove={(model) =>
                    setField(
                      'models',
                      form.models.filter((entry) => entry !== model),
                    )
                  }
                />
                <p className="text-muted-foreground text-xs">
                  {t('proxy.user-tokens.pattern-help')}
                </p>
                {(['allow', 'deny'] as const).map((key) => (
                  <div key={key} className="grid gap-1">
                    <Label htmlFor={fieldId(key)}>{t('proxy.user-tokens.pattern-' + key)}</Label>
                    <Input
                      id={fieldId(key)}
                      disabled={busy}
                      value={form[key]}
                      placeholder={key === 'allow' ? 'gemini-*, team-?' : '*-image*'}
                      onChange={(event) => setField(key, event.currentTarget.value)}
                      {...validation('models')}
                    />
                  </div>
                ))}
                {error('models')}
              </PolicySection>

              <PolicySection
                {...disclosure('ip')}
                title={t('proxy.user-tokens.ip')}
                summary={
                  ipCount
                    ? t('proxy.user-tokens.network-count', { count: ipCount })
                    : t('proxy.user-tokens.gateway-network-policy')
                }
              >
                <div className="space-y-1.5">
                  <Textarea
                    id={fieldId('addresses')}
                    aria-label={t('proxy.user-tokens.ip')}
                    value={form.ip}
                    rows={3}
                    spellCheck={false}
                    placeholder={t('proxy.user-tokens.ip-placeholder')}
                    className="min-h-0 resize-y font-mono text-xs"
                    {...validation('ip', fieldId('ip-help'))}
                    onChange={(event) => setField('ip', event.target.value)}
                  />
                  <p id={fieldId('ip-help')} className="text-muted-foreground text-xs">
                    {t('proxy.user-tokens.ip-help')}
                  </p>
                  {error('ip')}
                </div>
              </PolicySection>

              <PolicySection
                {...disclosure('limits')}
                title={t('proxy.user-tokens.usage-limits')}
                summary={
                  [rateSummary, budgetSummary].filter(Boolean).join(' · ') ||
                  t('proxy.user-tokens.unlimited')
                }
              >
                <div className="space-y-1.5">
                  <Label htmlFor={fieldId('rpm')}>{t('proxy.user-tokens.rpm')}</Label>
                  <Input
                    id={fieldId('rpm')}
                    inputMode="numeric"
                    value={form.rpm}
                    placeholder={t('proxy.user-tokens.unlimited')}
                    className="tabular-nums"
                    {...validation('rpm')}
                    onChange={(event) => setField('rpm', event.target.value)}
                  />
                  {error('rpm')}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={fieldId('mode')}>{t('proxy.user-tokens.token-limit')}</Label>
                  <div className="flex gap-2">
                    <Select
                      value={form.mode}
                      disabled={busy}
                      onValueChange={(value) => {
                        if (value === 'unlimited' || value === 'daily' || value === 'total') {
                          setField('mode', value);
                        }
                      }}
                    >
                      <SelectTrigger
                        id={fieldId('mode')}
                        className={form.mode === 'unlimited' ? 'w-full' : 'w-32 shrink-0'}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unlimited">
                          {t('proxy.user-tokens.unlimited')}
                        </SelectItem>
                        <SelectItem value="daily">{t('proxy.user-tokens.daily')}</SelectItem>
                        <SelectItem value="total">{t('proxy.user-tokens.total')}</SelectItem>
                      </SelectContent>
                    </Select>
                    {form.mode !== 'unlimited' && (
                      <Input
                        id={fieldId('budget')}
                        aria-label={t('proxy.user-tokens.budget-amount')}
                        placeholder={t('proxy.user-tokens.budget-amount')}
                        inputMode="numeric"
                        value={form.budget}
                        className="tabular-nums"
                        {...validation('budget')}
                        onChange={(event) => setField('budget', event.target.value)}
                      />
                    )}
                  </div>
                  {error('budget')}
                </div>
              </PolicySection>
            </div>
          </div>
        </fieldset>
      </div>
      <div className="border-border bg-card shrink-0 space-y-2 border-t px-5 py-3 sm:px-6">
        {errorMessage && (
          <p role="alert" className="text-destructive text-sm">
            {errorMessage}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={busy}>
            {t(editing ? 'proxy.user-tokens.save' : 'proxy.user-tokens.create')}
          </Button>
        </div>
      </div>
    </form>
  );
}
