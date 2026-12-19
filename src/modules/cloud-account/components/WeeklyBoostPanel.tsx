import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Timer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import type { WeeklyBoost } from '@/modules/config/types';
import type { CloudAccountView } from '../services/cloud-account-view';
import { weeklyBoostCandidates } from '../utils/weekly-boost';

const BoostContext = createContext<readonly string[]>([]);
const families = ['gemini', 'claude'] as const;
type Family = WeeklyBoost['family'];
const names = { gemini: 'Gemini', claude: 'Claude' };
let dismissedUntil = 0;
const suppressed = new Set<Family>();

export function WeeklyBoostBadge({ id }: { id: string }) {
  const { t } = useTranslation();
  const targets = useContext(BoostContext);
  return targets.includes(id) ? (
    <span className="text-primary inline-flex items-center gap-1 text-xs font-medium">
      <Timer className="size-3" />
      {t('cloud.card.boost-active')}
    </span>
  ) : null;
}

function pendingFamily(
  options: Record<Family, ReturnType<typeof weeklyBoostCandidates>>,
  selected: Family | undefined,
  muted: ReadonlySet<Family>,
  canRemind: boolean,
): Family | undefined {
  if (selected && options[selected].length) {
    return selected;
  }
  if (!canRemind) {
    return undefined;
  }
  for (const family of families) {
    if (options[family].length && !muted.has(family)) {
      return family;
    }
  }
  return undefined;
}

function selectionState(chosen: number, total: number) {
  if (!chosen) {
    return false;
  }
  return chosen === total ? true : 'indeterminate';
}

interface Props {
  accounts: readonly CloudAccountView[];
  value?: WeeklyBoost | null;
  onChange: (value: WeeklyBoost | null) => Promise<void>;
  children: ReactNode;
}

export function WeeklyBoostPanel({ accounts, value, onChange, children }: Props) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [now, setNow] = useState(Date.now);
  const [selection, setSelection] = useState<{ family: Family; ids: string[] } | null>(null);
  const [resumeAt, setResumeAt] = useState(dismissedUntil);
  const [muted, setMuted] = useState(() => new Set(suppressed));
  const [busy, setBusy] = useState(false);
  const active = useMemo(
    () => (value ? weeklyBoostCandidates(accounts, value.family, now, value) : []),
    [accounts, value, now],
  );
  const options = useMemo(
    () => ({
      gemini: weeklyBoostCandidates(accounts, 'gemini', now),
      claude: weeklyBoostCandidates(accounts, 'claude', now),
    }),
    [accounts, now],
  );
  const pending = active.length
    ? undefined
    : pendingFamily(options, selection?.family, muted, now >= resumeAt);
  const rows = pending ? options[pending] : [];
  const selected = new Set(
    selection?.family === pending && selection ? selection.ids : rows.map((row) => row.id),
  );
  const chosen = rows.filter((row) => selected.has(row.id));
  const nextReset = Math.min(
    ...active.map((item) => item.resetAt),
    ...rows.map((row) => row.resetAt),
  );
  useEffect(() => {
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(1, Math.min(60_000, nextReset - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [now, nextReset]);
  function open(family: Family) {
    setSelection({ family, ids: options[family].map((row) => row.id) });
  }
  function dismiss() {
    dismissedUntil = Date.now() + 7_200_000;
    setResumeAt(dismissedUntil);
    setSelection(null);
  }
  async function save(selection: WeeklyBoost | null) {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await onChange(selection);
      dismiss();
    } catch (error) {
      toast({ error, title: t('cloud.toast.updateSettingsFailed'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <BoostContext.Provider value={active.map((row) => row.id)}>
      {(active.length > 0 || families.some((f) => options[f].length > 0)) && (
        <section className="bg-muted/50 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <Timer className="text-primary size-4" />
          {active.length && value ? (
            <>
              <span className="flex-1 font-medium">
                {t('cloud.card.boost-active')} · {names[value.family]} ({active.length})
              </span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => save(null)}>
                {t('cloud.card.boost-stop')}
              </Button>
            </>
          ) : (
            <>
              <span className="flex-1">{t('cloud.card.boost-title')}</span>
              {families.map(
                (f) =>
                  options[f].length > 0 && (
                    <Button
                      key={f}
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => open(f)}
                    >
                      {names[f]} ({options[f].length})
                    </Button>
                  ),
              )}
            </>
          )}
        </section>
      )}
      {pending && (
        <Dialog
          open
          onOpenChange={(shown) => {
            if (!shown && !busy) {
              dismiss();
            }
          }}
        >
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {t('cloud.card.boost-title')} · {names[pending]}
              </DialogTitle>
              <DialogDescription>{t('cloud.card.boost-description')}</DialogDescription>
            </DialogHeader>
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox
                disabled={busy || !rows.length}
                checked={selectionState(chosen.length, rows.length)}
                onCheckedChange={(checked) =>
                  setSelection({ family: pending, ids: checked ? rows.map((row) => row.id) : [] })
                }
              />
              {t('cloud.card.boost-all')} ({chosen.length}/{rows.length})
            </label>
            <div className="max-h-[45vh] divide-y overflow-y-auto">
              {rows.map((row) => (
                <label
                  key={row.id}
                  className="hover:bg-muted flex cursor-pointer items-center gap-3 px-1 py-3"
                >
                  <Checkbox
                    disabled={busy}
                    checked={selected.has(row.id)}
                    onCheckedChange={(checked) =>
                      setSelection({
                        family: pending,
                        ids: checked
                          ? [...selected, row.id]
                          : [...selected].filter((id) => id !== row.id),
                      })
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{row.label}</span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {row.model}
                    </span>
                  </span>
                  <span className="text-right text-sm tabular-nums">
                    {row.percentage}%
                    <time
                      className="text-muted-foreground block text-xs"
                      dateTime={new Date(row.resetAt).toISOString()}
                    >
                      {new Date(row.resetAt).toLocaleString()}
                    </time>
                  </span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                disabled={busy}
                variant="ghost"
                onClick={() => {
                  suppressed.add(pending);
                  setMuted(new Set(suppressed));
                  setSelection(null);
                }}
              >
                {t('cloud.card.boost-mute')}
              </Button>
              <Button disabled={busy} variant="outline" onClick={dismiss}>
                {t('cloud.card.boost-later')}
              </Button>
              <Button
                disabled={busy || !chosen.length}
                onClick={() =>
                  save({
                    family: pending,
                    targets: chosen.map(({ id, resetAt }) => ({ id, resetAt })),
                  })
                }
              >
                {t('cloud.card.boost-start')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {children}
    </BoostContext.Provider>
  );
}
