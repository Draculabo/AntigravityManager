import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, FolderOpen, History, Download, Stethoscope } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { diagnosis } from './diagnosis/actions';
import { useToast } from '@/components/ui/use-toast';

type Preview = Awaited<ReturnType<typeof diagnosis.preview>>;
type Bundle = Awaited<ReturnType<typeof diagnosis.create>>;
type Step =
  | { kind: 'describe' }
  | { kind: 'review'; preview: Preview; keys: string[] }
  | { kind: 'ready'; bundle: Bundle }
  | { kind: 'history'; items: Bundle[] }
  | { kind: 'remove'; bundle: Bundle };
type Props = { source: 'error' | 'accounts' | 'settings'; details?: string };

export function CopyDiagnosisPrompt() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  async function copy() {
    setBusy(true);
    try {
      const path = await diagnosis.skillPath();
      await navigator.clipboard.writeText(t('diagnosis.prompt', { path }));
      toast({ title: t('diagnosis.paste'), variant: 'success' });
    } catch {
      toast({ title: t('diagnosis.failed'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" size="sm" disabled={busy} onClick={copy}>
      <Copy aria-hidden="true" />
      {t('diagnosis.copy')}
    </Button>
  );
}

export function DiagnosisButton({ source, details = '' }: Props) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>({ kind: 'describe' });
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'failed' | 'copied' | 'exported'>();
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setStatus(undefined);
    try {
      await action();
    } catch {
      setStatus('failed');
    } finally {
      setBusy(false);
    }
  }
  function preview() {
    return run(async () => {
      const result = await diagnosis.preview({ source, details: details || description });
      setStep({
        kind: 'review',
        preview: result,
        keys: result.sections.map((section) => section.key),
      });
    });
  }
  function history() {
    return run(async () => setStep({ kind: 'history', items: await diagnosis.list() }));
  }
  return (
    <Dialog
      onOpenChange={(open) => {
        setStatus(undefined);
        setStep({ kind: 'describe' });
        setDescription('');
        if (open && source !== 'settings') {
          preview();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={busy} type="button" size="sm" className="w-fit" variant="outline">
          <Stethoscope aria-hidden="true" />
          {t('diagnosis.title')}
        </Button>
      </DialogTrigger>
      <DialogContent className="z-[120] max-w-xl grid-cols-1" overlayClassName="z-[115]">
        <DialogHeader>
          <DialogTitle>{t('diagnosis.title')}</DialogTitle>
          <DialogDescription>{t(`diagnosis.${step.kind}`)}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="min-w-0 space-y-4" aria-busy={busy}>
          {step.kind === 'describe' && (
            <>
              {source === 'settings' && (
                <label className="block">
                  {t('diagnosis.description')}
                  <Textarea
                    className="mt-2"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={2000}
                  />
                </label>
              )}
              <Button type="button" onClick={preview}>
                {t('diagnosis.preview')}
              </Button>
            </>
          )}
          {step.kind === 'review' && (
            <>
              <div className="divide-y rounded-md border px-3">
                {step.preview.sections.map(({ key, text }) => (
                  <div className="flex items-start gap-3 py-2" key={key}>
                    <Checkbox
                      className="mt-1"
                      aria-label={t(`diagnosis.${key}`)}
                      checked={step.keys.includes(key)}
                      onCheckedChange={(checked) =>
                        setStep({
                          ...step,
                          keys: checked ? [...step.keys, key] : step.keys.filter((k) => k !== key),
                        })
                      }
                    />
                    <details className="min-w-0 flex-1" open={key === 'error'}>
                      <summary className="cursor-pointer font-medium">
                        {t(`diagnosis.${key}`)}
                      </summary>
                      <pre
                        translate="no"
                        tabIndex={0}
                        className="bg-muted mt-2 max-h-40 overflow-auto rounded p-2 text-xs break-all whitespace-pre-wrap select-text"
                      >
                        {text}
                      </pre>
                    </details>
                  </div>
                ))}
              </div>
              {step.preview.redactions.length > 0 && (
                <p className="text-muted-foreground text-xs">
                  {t('diagnosis.hidden')}{' '}
                  {step.preview.redactions.map((k) => t(`diagnosis.${k}`)).join(' · ')}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {source === 'settings' && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setStep({ kind: 'describe' });
                      setStatus(undefined);
                    }}
                  >
                    {t('common.cancel')}
                  </Button>
                )}
                <Button
                  type="button"
                  disabled={!step.keys.length}
                  onClick={() =>
                    run(async () => {
                      const bundle = await diagnosis.create({
                        id: step.preview.id,
                        keys: step.keys,
                        reproduction: '',
                      });
                      setStep({ kind: 'ready', bundle });
                    })
                  }
                >
                  {t('diagnosis.create')}
                </Button>
              </div>
            </>
          )}
          {step.kind === 'ready' && (
            <>
              <pre
                tabIndex={0}
                translate="no"
                className="bg-muted max-h-52 overflow-auto rounded-md p-3 text-xs break-all whitespace-pre-wrap select-text"
              >
                {step.bundle.instruction}
              </pre>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={() =>
                    run(async () => {
                      await navigator.clipboard.writeText(step.bundle.instruction);
                      setStatus('copied');
                    })
                  }
                >
                  <Copy aria-hidden="true" />
                  {t('diagnosis.copy')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    run(async () => {
                      if (!(await diagnosis.open(step.bundle.id))) {
                        setStatus('failed');
                      }
                    })
                  }
                >
                  <FolderOpen aria-hidden="true" />
                  {t('diagnosis.open')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    run(async () => {
                      if (await diagnosis.exportZip(step.bundle.id)) {
                        setStatus('exported');
                      }
                    })
                  }
                >
                  <Download aria-hidden="true" />
                  {t('diagnosis.export')}
                </Button>
              </div>
            </>
          )}
          {step.kind === 'history' && (
            <>
              <ul className="divide-y">
                {step.items.map((bundle) => (
                  <li
                    key={bundle.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <button
                      type="button"
                      className="text-primary text-left hover:underline"
                      onClick={() => {
                        setStatus(undefined);
                        setStep({ kind: 'ready', bundle });
                      }}
                    >
                      {new Date(bundle.createdAt).toLocaleString()} · {bundle.id.slice(0, 8)}
                    </button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setStatus(undefined);
                        setStep({ kind: 'remove', bundle });
                      }}
                    >
                      {t('diagnosis.delete')}
                    </Button>
                  </li>
                ))}
              </ul>
              {!step.items.length && <p>{t('diagnosis.empty')}</p>}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStatus(undefined);
                  setStep({ kind: 'describe' });
                }}
              >
                {t('diagnosis.new')}
              </Button>
            </>
          )}
          {step.kind === 'remove' && (
            <>
              <p className="select-text">{step.bundle.id}</p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" onClick={history}>
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() =>
                    run(async () => {
                      if (!(await diagnosis.remove(step.bundle.id))) {
                        setStatus('failed');
                        return;
                      }
                      setStep({ kind: 'history', items: await diagnosis.list() });
                    })
                  }
                >
                  {t('diagnosis.delete')}
                </Button>
              </div>
            </>
          )}
          {step.kind !== 'history' && step.kind !== 'remove' && (
            <Button type="button" size="sm" variant="ghost" onClick={history}>
              <History aria-hidden="true" />
              {t('diagnosis.saved')}
            </Button>
          )}
        </fieldset>
        {(busy || status) && (
          <p role={status === 'failed' ? 'alert' : 'status'} className="text-sm">
            {busy ? t('common.loading') : t(`diagnosis.${status}`)}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
