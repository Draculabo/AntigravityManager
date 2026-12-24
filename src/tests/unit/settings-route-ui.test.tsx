// @vitest-environment happy-dom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLOUD_ACCOUNT_ALERT_POLICY } from '@/modules/cloud-account/services/cloud-account-alert-policy.schema';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { serviceConfigPlaceholder } from '@/modules/config/settings-change';
import {
  DesktopPreferencesSchema,
  type SettingsConfig,
} from '@/modules/config/service-config.schema';
import { Route as SettingsRoute } from '@/routes/settings';

const state = vi.hoisted(() => ({
  saveConfig: vi.fn(async () => {}),
  retryService: vi.fn(async () => []),
  detectAgyCliExecutable: vi.fn(async () => '/usr/bin/agy'),
  patchConfiguredAgyBinary: vi.fn(async () => ({
    status: 'patched',
    architectures: ['x86_64'],
    backupPath: '/tmp/backup',
    format: 'pe',
  })),
  setTheme: vi.fn(),
  toast: vi.fn(),
  serviceAvailable: true,
  accountAlertPolicyAvailable: true,
  platform: 'win32',
  clarityAvailable: false,
  config: null as SettingsConfig | null,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: object) => ({ options }),
  Link: ({
    to,
    search,
    children,
    className,
  }: {
    to: string;
    search?: Record<string, string>;
    children: ReactNode;
    className?: string;
  }) => {
    const query = search ? `?${new URLSearchParams(search).toString()}` : '';
    return (
      <a href={`${to}${query}`} className={className}>
        {children}
      </a>
    );
  },
}));

vi.mock('@/components/shared/theme-provider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: state.setTheme }),
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: state.toast }),
}));

vi.mock('@/modules/config/hooks/useAppConfig', () => ({
  useAppConfig: () => ({
    config: state.config,
    isLoading: false,
    saveConfig: state.saveConfig,
    serviceAvailable: state.serviceAvailable,
    accountAlertPolicyAvailable: state.accountAlertPolicyAvailable,
    retryService: state.retryService,
    saveOutcomes: [],
    applyIssues: [],
    restartFields: [],
    applicationState: null,
    hasUnsavedChanges: false,
    isSaving: false,
    retrySave: vi.fn(async () => {}),
    recordServiceApplication: vi.fn(),
  }),
}));

vi.mock('@/modules/app-shell/actions/app', () => ({
  checkForUpdates: vi.fn(async () => ({ status: 'up-to-date' })),
  getAppVersion: vi.fn(async () => '1.2.3'),
  getPlatform: vi.fn(async () => state.platform),
}));

vi.mock('@/modules/app-shell/components/DesktopAppearanceSettings', () => ({
  DesktopAppearanceSettings: () => <div data-testid="desktop-appearance" />,
}));

vi.mock('@/modules/app-shell/DiagnosisButton', () => ({
  DiagnosisButton: () => <button type="button">diagnosis-wizard</button>,
  CopyDiagnosisPrompt: () => <button type="button">copy-diagnosis-prompt</button>,
}));

vi.mock('@/modules/antigravity-runtime/actions/system', () => ({
  detectAgyCliExecutable: state.detectAgyCliExecutable,
  getAntigravityArgs: vi.fn(async () => ['--flag']),
  openLogDirectory: vi.fn(async () => {}),
  patchConfiguredAgyBinary: state.patchConfiguredAgyBinary,
  selectAgyCliExecutable: vi.fn(async () => null),
  selectAntigravityExecutable: vi.fn(async () => null),
}));

vi.mock('@/shared/analytics/clarity', () => ({
  isClarityAvailable: () => state.clarityAvailable,
}));

vi.mock('@/modules/cloud-account/hooks/useCloudAccounts', () => ({
  useCloudAccounts: () => ({
    data: [],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useAutoSwitchModelsConfig: () => ({ data: {}, isLoading: false }),
  useSetAutoSwitchModelsConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useWeeklyWarmupConfig: () => ({
    data: { enabled: false, groups: [] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useSetWeeklyWarmupConfig: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));

vi.mock('@/modules/cloud-account/actions/cloud', () => ({
  getAutoSwitchScope: vi.fn(async () => ({ mode: 'all' })),
  setAutoSwitchScope: vi.fn(async () => ({ success: true })),
}));

vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      config: {
        wsl: {
          read: vi.fn(async () => ['Ubuntu:dev']),
          readAcp: vi.fn(async () => null),
          save: vi.fn(async (targets: string[]) => targets),
          saveAcp: vi.fn(async (target: string | null) => target),
        },
      },
      errorDiagnostics: {
        sources: vi.fn(async () => []),
        openDirectory: vi.fn(async () => {}),
      },
    },
  },
}));

vi.mock('@/modules/antigravity-runtime/components/ClaudeCoworkRuntimeSettings', () => ({
  ClaudeCoworkRuntimeSettings: ({ collapsible }: { collapsible?: boolean }) => (
    <details data-testid="cowork-runtime" data-collapsible={String(Boolean(collapsible))}>
      <summary>settings.cowork-runtime.title</summary>
      <div>cowork-body</div>
    </details>
  ),
}));

const SettingsPage = SettingsRoute.options.component!;

function renderSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPage />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

function switchTab(name: string) {
  const tab = screen.getByRole('tab', { name });
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.click(tab);
}

beforeEach(() => {
  vi.clearAllMocks();
  state.detectAgyCliExecutable.mockReset();
  state.detectAgyCliExecutable.mockResolvedValue('/usr/bin/agy');
  state.patchConfiguredAgyBinary.mockReset();
  state.patchConfiguredAgyBinary.mockResolvedValue({
    status: 'patched',
    architectures: ['x86_64'],
    backupPath: '/tmp/backup',
    format: 'pe',
  });
  state.serviceAvailable = true;
  state.accountAlertPolicyAvailable = true;
  state.platform = 'win32';
  state.clarityAvailable = false;
  state.config = {
    ...DesktopPreferencesSchema.strip().parse(DEFAULT_APP_CONFIG),
    ...serviceConfigPlaceholder(),
    ...DEFAULT_CLOUD_ACCOUNT_ALERT_POLICY,
    antigravity_cli_executable: null,
  };
});

afterEach(() => {
  cleanup();
});

describe('Settings route B+C layout', () => {
  it('renders four tabs and keeps high-frequency controls visible with client paths collapsed', async () => {
    const { client } = renderSettings();
    const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(tabs).toEqual([
      'settings.general',
      'settings.accounts',
      'settings.advanced',
      'settings.about.title',
    ]);

    expect(screen.getByRole('switch', { name: 'settings.darkMode' })).toBeTruthy();
    expect(screen.getByTestId('desktop-appearance')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'settings.account.auto_refresh' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'proxy.workspace.settings' }).getAttribute('href'),
    ).toBe('/proxy?view=settings');

    const clientSummary = screen.getByText('settings.account.client-setup');
    const clientDetails = clientSummary.closest('details');
    expect(clientDetails?.hasAttribute('open')).toBe(false);
    fireEvent.click(clientSummary);
    expect(clientDetails?.hasAttribute('open')).toBe(true);
    expect(clientDetails?.querySelector('#antigravity-executable')).toBeTruthy();
    expect(clientDetails?.querySelector('#antigravity-ide-executable')).toBeTruthy();
    expect(clientDetails?.querySelector('#antigravity-args')).toBeTruthy();
    expect(clientDetails?.querySelector('#antigravity-ide-args')).toBeTruthy();
    client.clear();
  });

  it('shows models tab priorities open and secondary disclosures collapsed', async () => {
    const { client } = renderSettings();
    const modelsTab = screen.getByRole('tab', { name: 'settings.accounts' });
    fireEvent.mouseDown(modelsTab, { button: 0 });
    fireEvent.click(modelsTab);

    expect(await screen.findByText('cloud.auto-switch-scope.title')).toBeTruthy();
    expect(screen.getByText('settings.weekly-warmup.title')).toBeTruthy();

    const autoSwitchModelsSummary = screen.getByText('settings.autoSwitchModels.title');
    expect(autoSwitchModelsSummary.closest('details')?.hasAttribute('open')).toBe(false);

    const visibilitySummary = screen.getByText('settings.modelVisibility.title');
    expect(visibilitySummary.closest('details')?.hasAttribute('open')).toBe(false);

    const wslTitleMatches = await screen.findAllByText('settings.account.wsl-title');
    const wslSummary = wslTitleMatches.find((element) => element.closest('summary'));
    expect(wslSummary).toBeTruthy();
    expect(wslSummary?.closest('details')?.hasAttribute('open')).toBe(false);
    fireEvent.click(wslSummary!);
    expect(wslSummary?.closest('details')?.hasAttribute('open')).toBe(true);
    client.clear();
  });

  it('isolates the agy CLI patch inside the Operations danger zone and respects empty path guard', async () => {
    const { client, rerender } = renderSettings();
    const opsTab = screen.getByRole('tab', { name: 'settings.advanced' });
    fireEvent.mouseDown(opsTab, { button: 0 });
    fireEvent.click(opsTab);

    expect(await screen.findByRole('button', { name: 'settings.cache.clear' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'action.openLogs' })).toBeTruthy();
    expect(
      screen.getByText('error-diagnostics.title').closest('details')?.hasAttribute('open'),
    ).toBe(false);
    expect(screen.getByTestId('cowork-runtime').getAttribute('data-collapsible')).toBe('true');

    const dangerZone = screen.getByRole('region', { name: 'settings.account.agy_patch_action' });
    const patchButton = within(dangerZone).getByRole<HTMLButtonElement>('button', {
      name: 'settings.account.agy_patch_action',
    });
    expect(patchButton.disabled).toBe(true);

    const cliInput = within(dangerZone).getByLabelText(
      'settings.account.antigravity_cli_executable',
    );
    fireEvent.change(cliInput, { target: { value: 'C:\\tools\\agy.exe' } });
    expect(patchButton.disabled).toBe(false);

    state.serviceAvailable = false;
    rerender(
      <QueryClientProvider client={client}>
        <SettingsPage />
      </QueryClientProvider>,
    );
    expect(patchButton.closest('fieldset')?.disabled).toBe(true);
    client.clear();
  });

  it('shows about metadata and privacy toggles with clarity disabled when unavailable', async () => {
    const { client } = renderSettings();
    const aboutTab = screen.getByRole('tab', { name: 'settings.about.title' });
    fireEvent.mouseDown(aboutTab, { button: 0 });
    fireEvent.click(aboutTab);

    expect(await screen.findByText('1.2.3')).toBeTruthy();
    expect(screen.getByText('CC BY-NC-SA 4.0')).toBeTruthy();
    expect(
      screen.getByRole('switch', { name: 'settings.privacy.clarity' }).hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.getByText('settings.privacy.clarity_unavailable')).toBeTruthy();
    client.clear();
  });

  it('shows service unavailable alert and retries when clicked', () => {
    state.serviceAvailable = false;
    const { client } = renderSettings();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('settings.service-unavailable');
    fireEvent.click(within(alert).getByRole('button', { name: 'settings.service-retry' }));
    expect(state.retryService).toHaveBeenCalledTimes(1);
    client.clear();
  });

  it('preserves unsaved client path and args drafts across tab switches while inactive tabs unmount', async () => {
    const { client } = renderSettings();

    fireEvent.click(screen.getByText('settings.account.client-setup'));
    fireEvent.change(screen.getByLabelText('settings.account.antigravity_ide_executable'), {
      target: { value: 'C:\\apps\\antigravity-ide.exe' },
    });
    fireEvent.change(screen.getByLabelText('settings.account.antigravity_executable'), {
      target: { value: 'C:\\apps\\antigravity.exe' },
    });
    fireEvent.change(screen.getByLabelText('settings.account.antigravity_args'), {
      target: { value: '--classic --verbose' },
    });
    fireEvent.change(screen.getByLabelText('settings.account.antigravity_ide_args'), {
      target: { value: '--ide --reuse-window' },
    });

    switchTab('settings.advanced');
    expect(screen.queryByLabelText('settings.account.antigravity_executable')).toBeNull();

    const cliInput = await screen.findByLabelText('settings.account.antigravity_cli_executable');
    fireEvent.change(cliInput, { target: { value: 'C:\\tools\\agy.exe' } });

    switchTab('settings.general');
    expect(screen.queryByLabelText('settings.account.antigravity_cli_executable')).toBeNull();

    fireEvent.click(screen.getByText('settings.account.client-setup'));
    expect(
      screen.getByLabelText<HTMLInputElement>('settings.account.antigravity_ide_executable').value,
    ).toBe('C:\\apps\\antigravity-ide.exe');
    expect(
      screen.getByLabelText<HTMLInputElement>('settings.account.antigravity_executable').value,
    ).toBe('C:\\apps\\antigravity.exe');
    expect(screen.getByLabelText<HTMLInputElement>('settings.account.antigravity_args').value).toBe(
      '--classic --verbose',
    );
    expect(
      screen.getByLabelText<HTMLInputElement>('settings.account.antigravity_ide_args').value,
    ).toBe('--ide --reuse-window');

    switchTab('settings.advanced');
    const restoredDangerZone = await screen.findByRole('region', {
      name: 'settings.account.agy_patch_action',
    });
    expect(
      within(restoredDangerZone).getByLabelText<HTMLInputElement>(
        'settings.account.antigravity_cli_executable',
      ).value,
    ).toBe('C:\\tools\\agy.exe');
    expect(
      within(restoredDangerZone).getByRole<HTMLButtonElement>('button', {
        name: 'settings.account.agy_patch_action',
      }).disabled,
    ).toBe(false);
    client.clear();
  });

  it('keeps in-flight agy patch disabled across tab switches and blocks duplicate clicks', async () => {
    state.config!.antigravity_cli_executable = 'C:\\tools\\agy.exe';
    let resolvePatch!: (value: {
      status: string;
      architectures: string[];
      backupPath: string;
      format: string;
    }) => void;
    state.patchConfiguredAgyBinary.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePatch = resolve;
        }),
    );

    const { client } = renderSettings();
    switchTab('settings.advanced');

    const dangerZone = await screen.findByRole('region', {
      name: 'settings.account.agy_patch_action',
    });
    const patchButton = within(dangerZone).getByRole<HTMLButtonElement>('button', {
      name: 'settings.account.agy_patch_action',
    });
    fireEvent.click(patchButton);
    const confirmation = within(await screen.findByRole('dialog'));
    expect(confirmation.getByText('C:\\tools\\agy.exe')).toBeTruthy();
    fireEvent.click(confirmation.getByRole('button', { name: 'common.cancel' }));
    expect(state.patchConfiguredAgyBinary).not.toHaveBeenCalled();
    fireEvent.click(patchButton);
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'settings.account.agy_patch_action',
      }),
    );
    expect(patchButton.disabled).toBe(true);
    await waitFor(() => {
      expect(state.patchConfiguredAgyBinary).toHaveBeenCalledTimes(1);
    });

    switchTab('settings.general');
    expect(screen.queryByRole('region', { name: 'settings.account.agy_patch_action' })).toBeNull();

    switchTab('settings.advanced');
    const restoredDangerZone = await screen.findByRole('region', {
      name: 'settings.account.agy_patch_action',
    });
    const restoredPatchButton = within(restoredDangerZone).getByRole<HTMLButtonElement>('button', {
      name: 'settings.account.agy_patch_action',
    });
    expect(restoredPatchButton.disabled).toBe(true);
    fireEvent.click(restoredPatchButton);
    expect(state.patchConfiguredAgyBinary).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePatch({
        status: 'patched',
        architectures: ['x86_64'],
        backupPath: '/tmp/backup',
        format: 'pe',
      });
    });

    await waitFor(() => {
      expect(restoredPatchButton.disabled).toBe(false);
    });
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'settings.account.agy_patch_success' }),
    );
    client.clear();
  });

  it('keeps in-flight agy detect disabled across tab switches and blocks duplicate clicks', async () => {
    let resolveDetect!: (value: string) => void;
    state.detectAgyCliExecutable.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDetect = resolve;
        }),
    );

    const { client } = renderSettings();
    switchTab('settings.advanced');

    const dangerZone = await screen.findByRole('region', {
      name: 'settings.account.agy_patch_action',
    });
    const detectButton = within(dangerZone).getByRole<HTMLButtonElement>('button', {
      name: 'settings.account.detect_antigravity_cli',
    });
    fireEvent.click(detectButton);
    expect(detectButton.disabled).toBe(true);
    expect(state.detectAgyCliExecutable).toHaveBeenCalledTimes(1);

    switchTab('settings.general');
    expect(screen.queryByRole('region', { name: 'settings.account.agy_patch_action' })).toBeNull();

    switchTab('settings.advanced');
    const restoredDangerZone = await screen.findByRole('region', {
      name: 'settings.account.agy_patch_action',
    });
    const restoredDetectButton = within(restoredDangerZone).getByRole<HTMLButtonElement>('button', {
      name: 'settings.account.detect_antigravity_cli',
    });
    expect(restoredDetectButton.disabled).toBe(true);
    fireEvent.click(restoredDetectButton);
    expect(state.detectAgyCliExecutable).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDetect('/usr/bin/agy');
    });

    await waitFor(() => {
      expect(restoredDetectButton.disabled).toBe(false);
    });
    expect(state.saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ antigravity_cli_executable: '/usr/bin/agy' }),
    );
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'settings.account.agy_cli_detected',
        description: '/usr/bin/agy',
      }),
    );
    client.clear();
  });
});
