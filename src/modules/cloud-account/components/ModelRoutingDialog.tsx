import { useState } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import { ModelRoutingRulesSchema, type ModelRoutingRules } from '@/modules/config/types';
import type { CloudAccountView } from '../services/cloud-account-view';

interface Props {
  accounts: readonly Pick<CloudAccountView, 'id' | 'email'>[];
  value?: ModelRoutingRules;
  onSave: (rules: ModelRoutingRules) => Promise<void>;
}

const empty: ModelRoutingRules = { accounts: [], bindings: [] };
const selectStyle = 'border-input bg-background h-9 min-w-0 rounded-md border px-2 text-sm';

export function ModelRoutingDialog({ accounts, value = empty, onSave }: Props) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rules, setRules] = useState(value);
  const options = new Map(accounts.map((a) => [a.id, a.email]));
  const unused = accounts.find((a) => !rules.accounts.some((r) => r.accountId === a.id));
  const count = value.accounts.length + value.bindings.filter((b) => b.enabled).length;
  const parsed = ModelRoutingRulesSchema.safeParse(rules);
  function label(name: string) {
    return t('cloud.card.routing-' + name);
  }
  function updateAccount(index: number, change: Partial<ModelRoutingRules['accounts'][number]>) {
    setRules({
      ...rules,
      accounts: rules.accounts.map((row, i) => (i === index ? { ...row, ...change } : row)),
    });
  }
  function updateBinding(index: number, change: Partial<ModelRoutingRules['bindings'][number]>) {
    setRules({
      ...rules,
      bindings: rules.bindings.map((row, i) => (i === index ? { ...row, ...change } : row)),
    });
  }
  async function save() {
    if (!parsed.success || busy) {
      return;
    }
    setBusy(true);
    try {
      await onSave(parsed.data);
      setOpen(false);
    } catch (error) {
      toast({ error, title: t('cloud.toast.updateSettingsFailed'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) {
          return;
        }
        if (next) {
          setRules(value);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <ShieldCheck className="size-4" />
          {label('title')}
          {count > 0 && ' (' + count + ')'}
        </Button>
      </DialogTrigger>
      <DialogContent
        overlayClassName="bg-zinc-900/25"
        className="max-h-[calc(100dvh-48px)] max-w-[580px] overflow-y-auto px-5 py-4"
      >
        <DialogHeader className="-mx-5 border-b px-5 pr-12 pb-3">
          <DialogTitle>{label('title')}</DialogTitle>
          <DialogDescription>{label('hint')}</DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-3" disabled={busy}>
          <legend className="font-medium">{label('access')}</legend>
          {rules.accounts.map((row, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                className={selectStyle + ' flex-1'}
                aria-label={label('account')}
                value={row.accountId}
                onChange={(e) => updateAccount(i, { accountId: e.target.value })}
              >
                {!options.has(row.accountId) && (
                  <option value={row.accountId}>
                    {label('missing')} ({row.accountId})
                  </option>
                )}
                {accounts.map((a) => (
                  <option
                    key={a.id}
                    value={a.id}
                    disabled={rules.accounts.some((r) => r !== row && r.accountId === a.id)}
                  >
                    {a.email}
                  </option>
                ))}
              </select>
              <select
                className={selectStyle}
                aria-label={label('access')}
                value={row.mode}
                onChange={(e) =>
                  updateAccount(i, { mode: e.target.value === 'allow' ? 'allow' : 'deny' })
                }
              >
                <option value="allow">{label('allow')}</option>
                <option value="deny">{label('deny')}</option>
              </select>
              <Input
                className="w-48"
                aria-label={label('patterns')}
                placeholder="gemini-*, claude-*"
                value={row.patterns.join(',')}
                onChange={(e) => updateAccount(i, { patterns: e.target.value.split(',') })}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={label('remove')}
                onClick={() =>
                  setRules({ ...rules, accounts: rules.accounts.filter((r) => r !== row) })
                }
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            disabled={!unused}
            onClick={() => {
              if (unused) {
                setRules({
                  ...rules,
                  accounts: [
                    ...rules.accounts,
                    { accountId: unused.id, mode: 'allow', patterns: [''] },
                  ],
                });
              }
            }}
          >
            {label('add-access')}
          </Button>
        </fieldset>
        <fieldset className="space-y-3" disabled={busy}>
          <legend className="font-medium">{label('bindings')}</legend>
          <p className="text-muted-foreground text-sm">{label('policy-hint')}</p>
          {rules.bindings.map((row, i) => (
            <div key={i} className="space-y-2 border-t pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <Checkbox
                  aria-label={label('enabled')}
                  checked={row.enabled}
                  onCheckedChange={(v) => updateBinding(i, { enabled: v === true })}
                />
                <Input
                  className="min-w-36 flex-1"
                  aria-label={label('pattern')}
                  placeholder="gemini-*"
                  value={row.pattern}
                  onChange={(e) => updateBinding(i, { pattern: e.target.value })}
                />
                <select
                  className={selectStyle}
                  aria-label={label('bindings')}
                  value={row.policy}
                  onChange={(e) =>
                    updateBinding(i, {
                      policy: e.target.value === 'exclusive' ? 'exclusive' : 'priority',
                    })
                  }
                >
                  <option value="priority">{label('priority')}</option>
                  <option value="exclusive">{label('exclusive')}</option>
                </select>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={label('remove')}
                  onClick={() =>
                    setRules({ ...rules, bindings: rules.bindings.filter((r) => r !== row) })
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <div className="grid max-h-36 gap-2 overflow-y-auto sm:grid-cols-2">
                {Array.from(new Set([...options.keys(), ...row.accountIds])).map((id) => (
                  <label key={id} className="flex min-w-0 items-center gap-2 text-sm">
                    <Checkbox
                      checked={row.accountIds.includes(id)}
                      onCheckedChange={(checked) =>
                        updateBinding(i, {
                          accountIds:
                            checked === true
                              ? [...row.accountIds, id]
                              : row.accountIds.filter((a) => a !== id),
                        })
                      }
                    />
                    <span className="truncate">
                      {options.get(id) ?? label('missing') + ' (' + id + ')'}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          <Button
            size="sm"
            variant="outline"
            disabled={!accounts.length || rules.bindings.length >= 256}
            onClick={() =>
              setRules({
                ...rules,
                bindings: [
                  ...rules.bindings,
                  { enabled: true, accountIds: [], policy: 'priority', pattern: '' },
                ],
              })
            }
          >
            {label('add-binding')}
          </Button>
        </fieldset>
        <div className="flex items-center justify-end gap-3">
          {!parsed.success && (
            <span role="status" className="text-destructive text-sm">
              {label('invalid')}
            </span>
          )}
          <Button disabled={busy || !parsed.success} onClick={save}>
            {label('save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
