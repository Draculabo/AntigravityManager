// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ORPCError } from '@orpc/client';
import type { WorkspaceProfileView } from '@/modules/workspace/types';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';

const state = vi.hoisted(() => ({
  language: 'en',
  mockToast: vi.fn(),
  mockSelectWorkspaceDirectory: vi.fn(),
  mockUseWorkspaces: vi.fn(),
  mockUseCloudAccounts: vi.fn(),
  mockUseCreateWorkspace: vi.fn(),
  mockUseUpdateWorkspace: vi.fn(),
  mockUseDeleteWorkspace: vi.fn(),
  mockUseLaunchWorkspace: vi.fn(),
  mockUseStopWorkspace: vi.fn(),
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: state.mockToast }),
  toast: state.mockToast,
}));

vi.mock('react-i18next', async () => {
  const { default: en } = await import('@/localization/en');
  const { default: zh } = await import('@/localization/zh-CN');
  return {
    useTranslation: () => ({
      i18n: { language: state.language === 'zh' ? 'zh-CN' : 'en' },
      t: (key: string, options?: string | Record<string, string | number | undefined>) => {
        const locale = state.language === 'zh' ? zh : en;
        const labels = key.startsWith('process-runtime.')
          ? locale['process-runtime']
          : locale['workspace-profile'];
        const label =
          Object.fromEntries(Object.entries(labels))[key.slice(key.indexOf('.') + 1)] ??
          (typeof options === 'string' ? options : key);
        return label.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
          typeof options === 'object' ? String(options[name] ?? '') : '',
        );
      },
    }),
  };
});

vi.mock('@/modules/workspace/actions/workspace', () => ({
  listWorkspaces: vi.fn().mockResolvedValue([]),
  getWorkspace: vi.fn().mockResolvedValue(null),
  createWorkspace: vi.fn().mockResolvedValue({}),
  updateWorkspace: vi.fn().mockResolvedValue({}),
  deleteWorkspace: vi.fn().mockResolvedValue(undefined),
  launchWorkspace: vi.fn().mockResolvedValue({ pid: 12345 }),
  stopWorkspace: vi.fn().mockResolvedValue(undefined),
  selectWorkspaceDirectory: (...args: unknown[]) => state.mockSelectWorkspaceDirectory(...args),
}));

vi.mock('@/modules/workspace/hooks/useWorkspaces', () => ({
  useWorkspaces: () => state.mockUseWorkspaces(),
  useCreateWorkspace: () => state.mockUseCreateWorkspace(),
  useUpdateWorkspace: () => state.mockUseUpdateWorkspace(),
  useDeleteWorkspace: () => state.mockUseDeleteWorkspace(),
  useLaunchWorkspace: () => state.mockUseLaunchWorkspace(),
  useStopWorkspace: () => state.mockUseStopWorkspace(),
  selectWorkspaceDirectory: (...args: unknown[]) => state.mockSelectWorkspaceDirectory(...args),
}));

vi.mock('@/modules/cloud-account/hooks/useCloudAccounts', () => ({
  useCloudAccounts: () => state.mockUseCloudAccounts(),
}));

import { WorkspaceCard } from '@/modules/workspace/components/WorkspaceCard';
import { WorkspaceDialog } from '@/modules/workspace/components/WorkspaceDialog';
import { DeleteWorkspaceDialog } from '@/modules/workspace/components/DeleteWorkspaceDialog';
import { WorkspacesView } from '@/modules/workspace/components/WorkspacesView';

const sampleAccount: CloudAccountView = {
  id: 'acc-1111-2222',
  provider: 'google',
  email: 'developer@example.com',
  name: 'Jane Developer',
  avatar_url: 'https://example.com/avatar.png',
  status: 'active',
  created_at: 1700000000,
  last_used: 1700000000,
  proxy_configured: false,
  quota: {
    subscription_tier: 'Pro',
    models: {},
  },
};

const sampleRunningWorkspace: WorkspaceProfileView = {
  id: 'ws-aaaa-1111',
  name: 'Frontend Core Project',
  accountId: 'acc-1111-2222',
  projectPath: '/home/user/projects/frontend-core',
  userDataDir: '/home/user/.config/AntigravityManager/profiles/ws-aaaa-1111',
  createdAt: 1710000000000,
  lastLaunchedAt: 1715000000000,
  status: {
    running: true,
    pid: 9876,
  },
  account: sampleAccount,
};

const sampleIdleWorkspace: WorkspaceProfileView = {
  id: 'ws-bbbb-2222',
  name: 'Backend API Service',
  accountId: 'acc-3333-4444',
  projectPath: '/home/user/projects/backend-api',
  userDataDir: '/home/user/.config/AntigravityManager/profiles/ws-bbbb-2222',
  createdAt: 1710000000000,
  lastLaunchedAt: null,
  status: {
    running: false,
  },
  account: undefined, // Unbound account test case
};

function createWrapper(options?: {
  workspaces?: WorkspaceProfileView[];
  accounts?: CloudAccountView[];
}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
    },
  });
  if (options?.workspaces !== undefined) {
    queryClient.setQueryData(['workspaces'], options.workspaces);
  }
  if (options?.accounts !== undefined) {
    queryClient.setQueryData(['cloudAccounts'], options.accounts);
  }
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('Workspace UI Components', () => {
  beforeEach(() => {
    state.language = 'en';
    vi.clearAllMocks();
    state.mockUseWorkspaces.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    state.mockUseCloudAccounts.mockReturnValue({ data: [sampleAccount] });
    state.mockUseCreateWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    state.mockUseUpdateWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    state.mockUseDeleteWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    state.mockUseLaunchWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    state.mockUseStopWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      writable: true,
      configurable: true,
    });
  });

  describe('WorkspaceCard', () => {
    it.each([
      ['matched', 'IDE account verified'],
      ['mismatch', 'The IDE Agent is signed in with a different account.'],
      ['unavailable', 'IDE account could not be verified.'],
    ] as const)('shows the %s IDE account state beside the binding', (agentIdentity, text) => {
      render(
        <WorkspaceCard
          workspace={{
            ...sampleRunningWorkspace,
            status: { ...sampleRunningWorkspace.status, agentIdentity },
          }}
          onLaunch={vi.fn()}
          onStop={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByRole('status')).toHaveTextContent(text);
      expect(screen.getByText(/Running \(PID: 9876\)/i)).toBeInTheDocument();
    });

    it('localizes unknown observation without displaying a stopped status', () => {
      state.language = 'zh';
      render(
        <WorkspaceCard
          workspace={{
            ...sampleIdleWorkspace,
            lastLaunchedAt: new Date(2026, 4, 6, 12).getTime(),
            status: { running: false, unknown: true },
          }}
          onLaunch={vi.fn()}
          onStop={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByRole('status')).toHaveTextContent('状态未知');
      expect(screen.getByText(/上次启动/)).toHaveTextContent('5月6日');
      expect(screen.queryByText('未运行')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '启动 IDE' })).toBeEnabled();
    });

    it('renders a running workspace without promising an unsupported focus action', () => {
      const onLaunch = vi.fn();
      const onStop = vi.fn();
      const onEdit = vi.fn();
      const onDelete = vi.fn();

      render(
        <WorkspaceCard
          workspace={sampleRunningWorkspace}
          onLaunch={onLaunch}
          onStop={onStop}
          onEdit={onEdit}
          onDelete={onDelete}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByText('Frontend Core Project')).toBeInTheDocument();
      expect(screen.getByText(/Running \(PID: 9876\)/i)).toBeInTheDocument();
      expect(screen.getByText('developer@example.com')).toBeInTheDocument();
      expect(screen.getByText('Jane Developer')).toBeInTheDocument();
      expect(screen.getByText('Pro')).toBeInTheDocument();
      expect(screen.getByText('/home/user/projects/frontend-core')).toBeInTheDocument();

      // Action buttons
      const focusBtn = screen.getByRole('button', { name: /Already running/i });
      expect(focusBtn).toBeDisabled();
      fireEvent.click(focusBtn);
      expect(onLaunch).not.toHaveBeenCalled();

      const stopBtn = screen.getByRole('button', { name: /Stop/i });
      expect(stopBtn).toBeInTheDocument();
      fireEvent.click(stopBtn);
      expect(onStop).toHaveBeenCalledWith('ws-aaaa-1111');
    });

    it('renders idle workspace without stop button and with Launch IDE button', () => {
      const onLaunch = vi.fn();
      const onStop = vi.fn();
      const onEdit = vi.fn();
      const onDelete = vi.fn();

      render(
        <WorkspaceCard
          workspace={sampleIdleWorkspace}
          onLaunch={onLaunch}
          onStop={onStop}
          onEdit={onEdit}
          onDelete={onDelete}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByText('Backend API Service')).toBeInTheDocument();
      expect(screen.getByText('Idle')).toBeInTheDocument();
      expect(screen.getByText('Unbound')).toBeInTheDocument();
      expect(screen.getByText(/Never launched/i)).toBeInTheDocument();

      const launchBtn = screen.getByRole('button', { name: /Launch IDE/i });
      expect(launchBtn).toBeInTheDocument();
      fireEvent.click(launchBtn);
      expect(onLaunch).toHaveBeenCalledWith('ws-bbbb-2222');

      // Stop button should not be present
      expect(screen.queryByRole('button', { name: /Stop/i })).not.toBeInTheDocument();
    });

    it('copies project path to clipboard on copy button click', async () => {
      render(
        <WorkspaceCard
          workspace={sampleRunningWorkspace}
          onLaunch={vi.fn()}
          onStop={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          toast={state.mockToast}
        />,
        { wrapper: createWrapper() },
      );

      const copyBtn = screen.getByRole('button', { name: /Copy project folder path/i });
      expect(copyBtn).toBeInTheDocument();
      fireEvent.click(copyBtn);

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        '/home/user/projects/frontend-core',
      );
      await waitFor(() => {
        expect(state.mockToast).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Path Copied',
          }),
        );
      });
    });
  });

  describe('WorkspaceDialog', () => {
    it('renders in create mode with empty fields and auto-managed directory preview', () => {
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      const onOpenChange = vi.fn();

      render(
        <WorkspaceDialog
          open={true}
          onOpenChange={onOpenChange}
          accounts={[sampleAccount]}
          onSubmit={onSubmit}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByText('Create New Workspace')).toBeInTheDocument();
      expect(screen.getByText('Created automatically when saved')).toBeInTheDocument();

      const nameInput = screen.getByLabelText(/Profile Name/i);
      expect((nameInput as HTMLInputElement).value).toBe('');
    });

    it('validates required fields on submission', async () => {
      const onSubmit = vi.fn().mockResolvedValue(undefined);

      render(
        <WorkspaceDialog
          open={true}
          onOpenChange={vi.fn()}
          accounts={[sampleAccount]}
          onSubmit={onSubmit}
        />,
        { wrapper: createWrapper() },
      );

      const submitBtn = screen.getByRole('button', { name: /Create Workspace/i });
      fireEvent.click(submitBtn);

      expect(await screen.findByText('Workspace profile name is required.')).toBeInTheDocument();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('populates project directory when native browse button is clicked', async () => {
      state.mockSelectWorkspaceDirectory.mockResolvedValueOnce('/home/user/selected-folder');
      const onSubmit = vi.fn().mockResolvedValue(undefined);

      render(
        <WorkspaceDialog
          open={true}
          onOpenChange={vi.fn()}
          accounts={[sampleAccount]}
          onSubmit={onSubmit}
          onSelectDirectory={state.mockSelectWorkspaceDirectory}
        />,
        { wrapper: createWrapper() },
      );

      const browseBtn = screen.getByRole('button', { name: /Browse for project folder/i });
      fireEvent.click(browseBtn);

      await waitFor(() => {
        const pathInput = screen.getByLabelText(/Project Directory/i) as HTMLInputElement;
        expect(pathInput.value).toBe('/home/user/selected-folder');
      });
    });

    it('renders in edit mode with existing workspace data and submits update payload', async () => {
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      const onOpenChange = vi.fn();

      render(
        <WorkspaceDialog
          open={true}
          onOpenChange={onOpenChange}
          workspace={sampleRunningWorkspace}
          accounts={[sampleAccount]}
          onSubmit={onSubmit}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByText('Edit Workspace Profile')).toBeInTheDocument();
      expect(
        screen.getByText('/home/user/.config/AntigravityManager/profiles/ws-aaaa-1111'),
      ).toBeInTheDocument();

      const nameInput = screen.getByLabelText(/Profile Name/i) as HTMLInputElement;
      expect(nameInput.value).toBe('Frontend Core Project');

      // Change name and submit
      fireEvent.change(nameInput, { target: { value: 'Updated Project Name' } });
      const submitBtn = screen.getByRole('button', { name: /Save Changes/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledWith({
          id: 'ws-aaaa-1111',
          name: 'Updated Project Name',
          accountId: 'acc-1111-2222',
          projectPath: '/home/user/projects/frontend-core',
        });
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });
    });
  });

  describe('DeleteWorkspaceDialog', () => {
    it('keeps a failed deletion open and exposes the recovery error', async () => {
      const onOpenChange = vi.fn();
      render(
        <DeleteWorkspaceDialog
          open={true}
          onOpenChange={onOpenChange}
          workspace={sampleIdleWorkspace}
          onConfirm={vi.fn().mockRejectedValue(new Error('Process observation unavailable'))}
        />,
        { wrapper: createWrapper() },
      );

      fireEvent.click(screen.getByRole('button', { name: /Delete Workspace/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Process observation unavailable');
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('renders active warning and disables delete button when workspace is running', () => {
      const onConfirm = vi.fn().mockResolvedValue(undefined);
      const onOpenChange = vi.fn();

      render(
        <DeleteWorkspaceDialog
          open={true}
          onOpenChange={onOpenChange}
          workspace={sampleRunningWorkspace}
          onConfirm={onConfirm}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByTestId('running-workspace-warning')).toBeInTheDocument();
      const deleteBtn = screen.getByRole('button', { name: /Delete Workspace/i });
      expect(deleteBtn).toBeDisabled();
    });

    it('defaults cleanup to checked and disables checkbox and delete while running', () => {
      const onConfirm = vi.fn().mockResolvedValue(undefined);
      const onOpenChange = vi.fn();

      render(
        <DeleteWorkspaceDialog
          open={true}
          onOpenChange={onOpenChange}
          workspace={sampleRunningWorkspace}
          onConfirm={onConfirm}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByTestId('running-workspace-warning')).toBeInTheDocument();
      const checkbox = screen.getByRole('checkbox', {
        name: /Permanently remove this workspace’s login and session data/i,
      });
      expect(checkbox).toBeChecked();
      expect(checkbox).toBeDisabled();
      expect(screen.getByText(sampleRunningWorkspace.userDataDir)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Cancel/i })).toHaveFocus();
      const deleteBtn = screen.getByRole('button', { name: /Delete Workspace/i });
      expect(deleteBtn).toBeDisabled();
    });

    it('allows deleting stopped workspace while keeping profile data when unchecked', async () => {
      const onConfirm = vi.fn().mockResolvedValue(undefined);
      const onOpenChange = vi.fn();

      render(
        <DeleteWorkspaceDialog
          open={true}
          onOpenChange={onOpenChange}
          workspace={sampleIdleWorkspace}
          onConfirm={onConfirm}
        />,
        { wrapper: createWrapper() },
      );

      const checkbox = screen.getByRole('checkbox', {
        name: /Permanently remove this workspace’s login and session data/i,
      });
      expect(checkbox).toBeChecked();
      fireEvent.click(checkbox);
      expect(checkbox).not.toBeChecked();

      fireEvent.click(screen.getByRole('button', { name: /Delete Workspace/i }));

      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith('ws-bbbb-2222', false);
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });
    });

    it('allows deleting stopped workspace and passes cleanUserDataDir preference', async () => {
      const onConfirm = vi.fn().mockResolvedValue(undefined);
      const onOpenChange = vi.fn();

      render(
        <DeleteWorkspaceDialog
          open={true}
          onOpenChange={onOpenChange}
          workspace={sampleIdleWorkspace}
          onConfirm={onConfirm}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.queryByTestId('running-workspace-warning')).not.toBeInTheDocument();

      const deleteBtn = screen.getByRole('button', { name: /Delete Workspace/i });
      expect(deleteBtn).not.toBeDisabled();
      fireEvent.click(deleteBtn);

      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledWith('ws-bbbb-2222', true);
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });
    });
  });

  describe('WorkspacesView', () => {
    it.each([
      {
        language: 'en',
        button: 'Launch IDE',
        title: 'Launch Failed',
        description:
          'The configured Antigravity executable file could not be found. Select the file again in Settings under Client locations and launch options.',
      },
      {
        language: 'zh',
        button: '启动 IDE',
        title: '启动失败',
        description:
          '找不到当前配置的 Antigravity 可执行文件。请在设置的「客户端位置与启动设置」中重新选择文件。',
      },
    ])('shows how to fix a stale executable path in $language', async (testCase) => {
      state.language = testCase.language;
      state.mockUseLaunchWorkspace.mockReturnValue({
        mutateAsync: vi.fn().mockRejectedValue(
          new ORPCError('INTERNAL_SERVER_ERROR', {
            message: 'Antigravity process operation: configured-executable-missing',
            data: {
              appErrorCode: 'ANTIGRAVITY_PROCESS_FAILED',
              messageKey: 'process-runtime.configured-executable-missing',
              reportToSentry: false,
            },
          }),
        ),
        isPending: false,
      });
      render(<WorkspacesView workspaces={[sampleIdleWorkspace]} accounts={[]} />, {
        wrapper: createWrapper(),
      });

      fireEvent.click(screen.getByRole('button', { name: testCase.button }));

      await waitFor(() =>
        expect(state.mockToast).toHaveBeenCalledWith({
          title: testCase.title,
          description: testCase.description,
          variant: 'destructive',
        }),
      );
    });

    it('renders empty state when there are no workspaces', () => {
      state.mockUseWorkspaces.mockReturnValue({
        data: [],
        isLoading: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });
      state.mockUseCloudAccounts.mockReturnValue({ data: [sampleAccount] });
      state.mockUseCreateWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      state.mockUseUpdateWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      state.mockUseDeleteWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      state.mockUseLaunchWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      state.mockUseStopWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<WorkspacesView workspaces={[]} isLoading={false} accounts={[sampleAccount]} />, {
        wrapper: createWrapper(),
      });

      expect(screen.getByTestId('empty-workspaces-state')).toBeInTheDocument();
      expect(screen.getByText('No workspaces configured yet')).toBeInTheDocument();
    });

    it('renders workspace card grid and filters by search query', () => {
      state.mockUseWorkspaces.mockReturnValue({
        data: [sampleRunningWorkspace, sampleIdleWorkspace],
        isLoading: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });
      state.mockUseCloudAccounts.mockReturnValue({ data: [sampleAccount] });
      state.mockUseCreateWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      state.mockUseUpdateWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      state.mockUseDeleteWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      state.mockUseLaunchWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      state.mockUseStopWorkspace.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(
        <WorkspacesView
          workspaces={[sampleRunningWorkspace, sampleIdleWorkspace]}
          isLoading={false}
          accounts={[sampleAccount]}
        />,
        { wrapper: createWrapper() },
      );

      expect(screen.getByTestId('workspaces-grid')).toBeInTheDocument();
      expect(screen.getByText('Frontend Core Project')).toBeInTheDocument();
      expect(screen.getByText('Backend API Service')).toBeInTheDocument();

      // Search filtering
      const searchInput = screen.getByPlaceholderText(
        /Search workspaces by name, path, account.../i,
      );
      fireEvent.change(searchInput, { target: { value: 'frontend' } });

      expect(screen.getByText('Frontend Core Project')).toBeInTheDocument();
      expect(screen.queryByText('Backend API Service')).not.toBeInTheDocument();

      // Search mismatch
      fireEvent.change(searchInput, { target: { value: 'nonexistent-query' } });
      expect(screen.getByTestId('search-mismatch-state')).toBeInTheDocument();
    });

    it('hides the empty state when loading fails without cached workspaces and keeps retry working', () => {
      const refetch = vi.fn();
      state.mockUseWorkspaces.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: true,
        error: new Error('Offline: synthetic review failure'),
        refetch,
      });

      render(<WorkspacesView accounts={[sampleAccount]} />, {
        wrapper: createWrapper(),
      });

      expect(screen.getByText('Failed to load workspaces')).toBeInTheDocument();
      expect(screen.getByText('Offline: synthetic review failure')).toBeInTheDocument();
      expect(screen.queryByTestId('empty-workspaces-state')).not.toBeInTheDocument();
      expect(screen.queryByText('No workspaces configured yet')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Create Your First Workspace/i }),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(refetch).toHaveBeenCalledTimes(1);
    });

    it('keeps cached workspaces visible when loading fails and preserves retry', () => {
      const refetch = vi.fn();
      state.mockUseWorkspaces.mockReturnValue({
        data: [sampleRunningWorkspace],
        isLoading: false,
        isError: true,
        error: new Error('Offline: synthetic review failure'),
        refetch,
      });

      render(<WorkspacesView accounts={[sampleAccount]} />, {
        wrapper: createWrapper(),
      });

      expect(screen.getByText('Failed to load workspaces')).toBeInTheDocument();
      expect(screen.getByText('Offline: synthetic review failure')).toBeInTheDocument();
      expect(screen.getByTestId('workspaces-grid')).toBeInTheDocument();
      expect(screen.getByText('Frontend Core Project')).toBeInTheDocument();
      expect(screen.queryByTestId('empty-workspaces-state')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(refetch).toHaveBeenCalledTimes(1);
    });
  });
});
