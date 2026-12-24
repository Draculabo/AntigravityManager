import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, FolderOpen, Loader2, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { SettingsDisclosureCard } from '@/modules/config/components/SettingsDisclosureCard';
import type { SettingsConfig } from '@/modules/config/service-config.schema';
import {
  detectAgyCliExecutable,
  getAntigravityArgs,
  patchConfiguredAgyBinary,
  selectAgyCliExecutable,
  selectAntigravityExecutable,
} from '../actions/system';

interface UseAntigravityClientLaunchSettingsOptions {
  config: SettingsConfig | undefined;
  saveConfig: (next: SettingsConfig) => Promise<void>;
}

export interface ClientLaunchOptionsState {
  antigravityExecutable: string;
  antigravityIdeExecutable: string;
  antigravityArgs: string;
  antigravityIdeArgs: string;
  configuredCount: number;
  setAntigravityExecutableDraft: (value: string) => void;
  setAntigravityIdeExecutableDraft: (value: string) => void;
  setAntigravityArgsDraft: (value: string) => void;
  setAntigravityIdeArgsDraft: (value: string) => void;
  saveAntigravityExecutable: (value: string) => Promise<void>;
  handleSelectAntigravityExecutable: () => Promise<void>;
  saveAntigravityIdeExecutable: (value: string) => Promise<void>;
  handleSelectAntigravityIdeExecutable: () => Promise<void>;
  saveAntigravityArgs: (value: string) => Promise<void>;
  handleDetectAntigravityArgs: () => Promise<void>;
  saveAntigravityIdeArgs: (value: string) => Promise<void>;
  handleDetectAntigravityIdeArgs: () => Promise<void>;
}

export interface AgyCliPatchState {
  antigravityCliExecutable: string;
  isDetectingAgy: boolean;
  isPatchingAgy: boolean;
  setAntigravityCliExecutableDraft: (value: string) => void;
  saveAntigravityCliExecutable: (value: string) => Promise<void>;
  handleSelectAntigravityCliExecutable: () => Promise<void>;
  handleDetectAntigravityCliExecutable: () => Promise<void>;
  handlePatchAgyBinary: () => Promise<void>;
}

export interface AntigravityClientLaunchSettingsState {
  launchOptions: ClientLaunchOptionsState;
  agyCliPatch: AgyCliPatchState;
}

interface ClientLaunchOptionsDisclosureProps {
  state: ClientLaunchOptionsState;
  disabled: boolean;
}

interface AgyCliPatchDangerCardProps {
  state: AgyCliPatchState;
  disabled: boolean;
}

function parseArgsInput(value: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (const char of value.trim()) {
    if ((char === '"' || char === "'") && !quote) {
      quote = char;
      continue;
    }

    if (quote === char) {
      quote = null;
      continue;
    }

    if (/\s/.test(char) && !quote) {
      if (current) {
        args.push(current);
        current = '';
      }
      continue;
    }

    current += char;
  }

  if (current) {
    args.push(current);
  }

  return args;
}

export function useAntigravityClientLaunchSettings({
  config,
  saveConfig,
}: UseAntigravityClientLaunchSettingsOptions): AntigravityClientLaunchSettingsState {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [antigravityExecutableDraft, setAntigravityExecutable] = useState<string | null>(null);
  const [antigravityIdeExecutableDraft, setAntigravityIdeExecutable] = useState<string | null>(
    null,
  );
  const [antigravityCliExecutableDraft, setAntigravityCliExecutable] = useState<string | null>(
    null,
  );
  const [antigravityArgsDraft, setAntigravityArgs] = useState<string | null>(null);
  const [antigravityIdeArgsDraft, setAntigravityIdeArgs] = useState<string | null>(null);
  const [isDetectingAgy, setIsDetectingAgy] = useState(false);
  const [isPatchingAgy, setIsPatchingAgy] = useState(false);

  const antigravityExecutable = antigravityExecutableDraft ?? config?.antigravity_executable ?? '';
  const antigravityIdeExecutable =
    antigravityIdeExecutableDraft ?? config?.antigravity_ide_executable ?? '';
  const antigravityCliExecutable =
    antigravityCliExecutableDraft ?? config?.antigravity_cli_executable ?? '';
  const antigravityArgs = antigravityArgsDraft ?? (config?.antigravity_args || []).join(' ');
  const antigravityIdeArgs =
    antigravityIdeArgsDraft ?? (config?.antigravity_ide_args || []).join(' ');

  const configuredCount = [
    config?.antigravity_ide_executable,
    config?.antigravity_executable,
    (config?.antigravity_args || []).join(' '),
    (config?.antigravity_ide_args || []).join(' '),
  ].filter((entry) => Boolean(entry?.trim())).length;

  const saveAntigravityExecutable = async (value: string) => {
    const executablePath = value.trim();
    setAntigravityExecutable(null);
    if (config) {
      await saveConfig({
        ...config,
        antigravity_executable: executablePath || null,
      });
    }
  };

  const handleSelectAntigravityExecutable = async () => {
    const selectedPath = await selectAntigravityExecutable('classic');
    if (selectedPath) {
      await saveAntigravityExecutable(selectedPath);
    }
  };

  const saveAntigravityIdeExecutable = async (value: string) => {
    const executablePath = value.trim();
    setAntigravityIdeExecutable(null);
    if (config) {
      await saveConfig({
        ...config,
        antigravity_ide_executable: executablePath || null,
      });
    }
  };

  const handleSelectAntigravityIdeExecutable = async () => {
    const selectedPath = await selectAntigravityExecutable('ide');
    if (selectedPath) {
      await saveAntigravityIdeExecutable(selectedPath);
    }
  };

  const saveAntigravityCliExecutable = async (value: string) => {
    const executablePath = value.trim();
    setAntigravityCliExecutable(null);
    if (config) {
      await saveConfig({
        ...config,
        antigravity_cli_executable: executablePath || null,
      });
    }
  };

  const handleSelectAntigravityCliExecutable = async () => {
    const selectedPath = await selectAgyCliExecutable();
    if (selectedPath) {
      await saveAntigravityCliExecutable(selectedPath);
    }
  };

  const handleDetectAntigravityCliExecutable = async () => {
    setIsDetectingAgy(true);
    try {
      const detectedPath = await detectAgyCliExecutable();
      await saveAntigravityCliExecutable(detectedPath);
      toast({
        title: t('settings.account.agy_cli_detected'),
        description: detectedPath,
      });
    } catch (error) {
      toast({
        error,
        title: t('settings.account.agy_cli_detect_failed'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      setIsDetectingAgy(false);
    }
  };

  const handlePatchAgyBinary = async () => {
    setIsPatchingAgy(true);
    try {
      await saveAntigravityCliExecutable(antigravityCliExecutable);
      const result = await patchConfiguredAgyBinary();
      const statusKey =
        result.status === 'patched'
          ? 'settings.account.agy_patch_success'
          : 'settings.account.agy_patch_already_applied';
      toast({
        title: t(statusKey),
        description: t('settings.account.agy_patch_result', {
          architectures: result.architectures.join(', '),
          backupPath: result.backupPath || t('settings.account.agy_patch_no_backup'),
          format: result.format,
        }),
      });
    } catch (error) {
      toast({
        error,
        title: t('settings.account.agy_patch_failed'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      setIsPatchingAgy(false);
    }
  };

  const saveAntigravityArgs = async (value: string) => {
    const launchArgs = parseArgsInput(value);
    setAntigravityArgs(null);
    if (config) {
      await saveConfig({
        ...config,
        antigravity_args: launchArgs,
      });
    }
  };

  const handleDetectAntigravityArgs = async () => {
    const detectedArgs = await getAntigravityArgs('classic');
    setAntigravityArgs(null);
    if (config) {
      await saveConfig({
        ...config,
        antigravity_args: detectedArgs,
      });
    }
  };

  const saveAntigravityIdeArgs = async (value: string) => {
    const launchArgs = parseArgsInput(value);
    setAntigravityIdeArgs(null);
    if (config) {
      await saveConfig({
        ...config,
        antigravity_ide_args: launchArgs,
      });
    }
  };

  const handleDetectAntigravityIdeArgs = async () => {
    const detectedArgs = await getAntigravityArgs('ide');
    setAntigravityIdeArgs(null);
    if (config) {
      await saveConfig({
        ...config,
        antigravity_ide_args: detectedArgs,
      });
    }
  };

  return {
    launchOptions: {
      antigravityExecutable,
      antigravityIdeExecutable,
      antigravityArgs,
      antigravityIdeArgs,
      configuredCount,
      setAntigravityExecutableDraft: setAntigravityExecutable,
      setAntigravityIdeExecutableDraft: setAntigravityIdeExecutable,
      setAntigravityArgsDraft: setAntigravityArgs,
      setAntigravityIdeArgsDraft: setAntigravityIdeArgs,
      saveAntigravityExecutable,
      handleSelectAntigravityExecutable,
      saveAntigravityIdeExecutable,
      handleSelectAntigravityIdeExecutable,
      saveAntigravityArgs,
      handleDetectAntigravityArgs,
      saveAntigravityIdeArgs,
      handleDetectAntigravityIdeArgs,
    },
    agyCliPatch: {
      antigravityCliExecutable,
      isDetectingAgy,
      isPatchingAgy,
      setAntigravityCliExecutableDraft: setAntigravityCliExecutable,
      saveAntigravityCliExecutable,
      handleSelectAntigravityCliExecutable,
      handleDetectAntigravityCliExecutable,
      handlePatchAgyBinary,
    },
  };
}

export function ClientLaunchOptionsDisclosure({
  state,
  disabled,
}: ClientLaunchOptionsDisclosureProps) {
  const { t } = useTranslation();

  const summary =
    state.configuredCount > 0 ? `${state.configuredCount}/4` : t('settings.modelMapping.default');

  return (
    <SettingsDisclosureCard
      title={t('settings.account.client-setup')}
      description={t('settings.account.client-setup-description')}
      summary={summary}
    >
      <fieldset disabled={disabled} className="divide-border -my-2 divide-y">
        <div className="space-y-2 py-3.5">
          <div className="space-y-0.5">
            <Label htmlFor="antigravity-ide-executable">
              {t('settings.account.antigravity_ide_executable')}
            </Label>
            <p className="text-muted-foreground text-xs">
              {t('settings.account.antigravity_ide_executable_desc')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="antigravity-ide-executable"
              className="min-w-0 flex-1 basis-52 font-mono text-xs"
              value={state.antigravityIdeExecutable}
              placeholder={t('settings.account.antigravity_ide_executable_placeholder')}
              onChange={(event) => state.setAntigravityIdeExecutableDraft(event.target.value)}
              onBlur={() => {
                state.saveAntigravityIdeExecutable(state.antigravityIdeExecutable);
              }}
            />
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => {
                  state.handleSelectAntigravityIdeExecutable();
                }}
                aria-label={t('settings.account.choose-file')}
              >
                <FolderOpen className="size-4" aria-hidden="true" />
              </Button>
              {state.antigravityIdeExecutable ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => {
                    state.saveAntigravityIdeExecutable('');
                  }}
                  aria-label={t('settings.account.clear-field')}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="space-y-2 py-3.5">
          <div className="space-y-0.5">
            <Label htmlFor="antigravity-executable">
              {t('settings.account.antigravity_executable')}
            </Label>
            <p className="text-muted-foreground text-xs">
              {t('settings.account.antigravity_executable_desc')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="antigravity-executable"
              className="min-w-0 flex-1 basis-52 font-mono text-xs"
              value={state.antigravityExecutable}
              placeholder={t('settings.account.antigravity_executable_placeholder')}
              onChange={(event) => state.setAntigravityExecutableDraft(event.target.value)}
              onBlur={() => {
                state.saveAntigravityExecutable(state.antigravityExecutable);
              }}
            />
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => {
                  state.handleSelectAntigravityExecutable();
                }}
                aria-label={t('settings.account.choose-file')}
              >
                <FolderOpen className="size-4" aria-hidden="true" />
              </Button>
              {state.antigravityExecutable ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => {
                    state.saveAntigravityExecutable('');
                  }}
                  aria-label={t('settings.account.clear-field')}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="space-y-2 py-3.5">
          <div className="space-y-0.5">
            <Label htmlFor="antigravity-args">{t('settings.account.antigravity_args')}</Label>
            <p className="text-muted-foreground text-xs">
              {t('settings.account.antigravity_args_desc')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="antigravity-args"
              className="min-w-0 flex-1 basis-52 font-mono text-xs"
              value={state.antigravityArgs}
              placeholder={t('settings.account.antigravity_args_placeholder')}
              onChange={(event) => state.setAntigravityArgsDraft(event.target.value)}
              onBlur={() => {
                state.saveAntigravityArgs(state.antigravityArgs);
              }}
            />
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  state.handleDetectAntigravityArgs();
                }}
                className="shrink-0"
              >
                {t('settings.account.detect_antigravity_args')}
              </Button>
              {state.antigravityArgs ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => {
                    state.saveAntigravityArgs('');
                  }}
                  aria-label={t('settings.account.clear-field')}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="space-y-2 py-3.5">
          <div className="space-y-0.5">
            <Label htmlFor="antigravity-ide-args">
              {t('settings.account.antigravity_ide_args')}
            </Label>
            <p className="text-muted-foreground text-xs">
              {t('settings.account.antigravity_ide_args_desc')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="antigravity-ide-args"
              className="min-w-0 flex-1 basis-52 font-mono text-xs"
              value={state.antigravityIdeArgs}
              placeholder={t('settings.account.antigravity_ide_args_placeholder')}
              onChange={(event) => state.setAntigravityIdeArgsDraft(event.target.value)}
              onBlur={() => {
                state.saveAntigravityIdeArgs(state.antigravityIdeArgs);
              }}
            />
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  state.handleDetectAntigravityIdeArgs();
                }}
                className="shrink-0"
              >
                {t('settings.account.detect_antigravity_args')}
              </Button>
              {state.antigravityIdeArgs ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => {
                    state.saveAntigravityIdeArgs('');
                  }}
                  aria-label={t('settings.account.clear-field')}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </fieldset>
    </SettingsDisclosureCard>
  );
}

export function AgyCliPatchDangerCard({ state, disabled }: AgyCliPatchDangerCardProps) {
  const { t } = useTranslation();

  return (
    <section
      aria-labelledby="agy-danger-zone-title"
      className="border-destructive/30 bg-destructive/5 dark:bg-destructive/10 rounded-lg border"
    >
      <div className="border-destructive/20 flex items-start gap-2.5 border-b px-4 py-3.5 sm:px-5">
        <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="agy-danger-zone-title" className="text-destructive text-sm font-semibold">
            {t('settings.account.agy_patch_action')}
          </h2>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {t('settings.account.antigravity_cli_executable_desc')}
          </p>
        </div>
      </div>
      <div className="p-4 sm:p-5">
        <fieldset disabled={disabled} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="antigravity-cli-executable">
              {t('settings.account.antigravity_cli_executable')}
            </Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="antigravity-cli-executable"
                className="min-w-0 flex-1 basis-52 font-mono text-xs"
                value={state.antigravityCliExecutable}
                placeholder={t('settings.account.antigravity_cli_executable_placeholder')}
                onChange={(event) => state.setAntigravityCliExecutableDraft(event.target.value)}
                onBlur={() => {
                  state.saveAntigravityCliExecutable(state.antigravityCliExecutable);
                }}
              />
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={state.isDetectingAgy}
                  onClick={() => {
                    state.handleDetectAntigravityCliExecutable();
                  }}
                >
                  {state.isDetectingAgy ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="size-4" aria-hidden="true" />
                  )}
                  {t('settings.account.detect_antigravity_cli')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => {
                    state.handleSelectAntigravityCliExecutable();
                  }}
                  aria-label={t('settings.account.choose-file')}
                >
                  <FolderOpen className="size-4" aria-hidden="true" />
                </Button>
                {state.antigravityCliExecutable ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => {
                      state.saveAntigravityCliExecutable('');
                    }}
                    aria-label={t('settings.account.clear-field')}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          <div className="bg-card border-destructive/25 flex flex-col gap-3 rounded-md border p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-muted-foreground text-xs">{t('settings.account.agy_patch_desc')}</p>
            <Dialog>
              <DialogTrigger asChild>
                <Button
                  type="button"
                  variant="destructive"
                  className="shrink-0"
                  disabled={!state.antigravityCliExecutable.trim() || state.isPatchingAgy}
                >
                  {state.isPatchingAgy ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : null}
                  {t('settings.account.agy_patch_action')}
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle className="text-destructive">
                    {t('settings.account.agy_patch_action')}
                  </DialogTitle>
                  <DialogDescription>{t('settings.account.agy_patch_desc')}</DialogDescription>
                </DialogHeader>
                <code className="bg-muted rounded-md p-3 text-xs wrap-anywhere">
                  {state.antigravityCliExecutable}
                </code>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button type="button" variant="outline" autoFocus>
                      {t('common.cancel')}
                    </Button>
                  </DialogClose>
                  <DialogClose asChild>
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={
                        disabled || !state.antigravityCliExecutable.trim() || state.isPatchingAgy
                      }
                      onClick={state.handlePatchAgyBinary}
                    >
                      {t('settings.account.agy_patch_action')}
                    </Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </fieldset>
      </div>
    </section>
  );
}
