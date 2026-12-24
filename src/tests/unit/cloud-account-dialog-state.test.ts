import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudAccountLoginDialog } from '@/modules/cloud-account/components/CloudAccountLoginDialog';
import { CloudAccountTransferMenu } from '@/modules/cloud-account/components/CloudAccountTransferMenu';
import {
  AccountSelectionProvider,
  useAccountSelection,
} from '@/modules/cloud-account/stores/AccountSelectionProvider';

const actions = vi.hoisted(() => ({
  listOAuthClients: vi.fn(),
  prepareOAuthSession: vi.fn(),
  openOAuthSession: vi.fn(),
  copyOAuthSessionLink: vi.fn(),
  waitForOAuthSession: vi.fn(),
  submitOAuthSessionCallback: vi.fn(),
  cancelOAuthSession: vi.fn(),
  importCloudAccountRefreshToken: vi.fn(),
  setActiveOAuthClient: vi.fn(),
  exportCloudAccounts: vi.fn(),
  importCloudAccounts: vi.fn(),
  getCloudAccountFileImportProgress: vi.fn(),
  previewLocalImport: vi.fn(),
  toast: vi.fn(),
  parentRender: vi.fn(),
  siblingRender: vi.fn(),
}));
vi.mock('@/modules/cloud-account/actions/cloud', () => actions);
vi.mock('@/modules/cloud-account/local-import/hooks/useLocalAccountImport', () => ({
  useLocalAccountImport: () => ({
    preview: { mutateAsync: actions.previewLocalImport, reset: () => {} },
    confirm: { reset: () => {} },
    discard: { mutateAsync: () => Promise.resolve() },
  }),
}));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: actions.toast }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const clients: QueryClient[] = [];
beforeEach(() => {
  actions.listOAuthClients.mockResolvedValue([
    { key: 'active-client', label: 'Active client', is_active: true },
  ]);
  actions.prepareOAuthSession.mockResolvedValue({ sessionId: 'session-1' });
  actions.waitForOAuthSession.mockImplementation(() => new Promise(() => {}));
  actions.cancelOAuthSession.mockResolvedValue(undefined);
  actions.openOAuthSession.mockResolvedValue(undefined);
  actions.copyOAuthSessionLink.mockResolvedValue(undefined);
  actions.submitOAuthSessionCallback.mockResolvedValue(undefined);
  actions.setActiveOAuthClient.mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => cleanup());
  clients.splice(0).forEach((client) => client.clear());
  vi.resetAllMocks();
});

function renderDialogs() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(queryClient);
  function AccountGridSibling() {
    actions.siblingRender();
    return createElement('div', null, 'Account grid');
  }
  function SelectAccounts() {
    const select = useAccountSelection((state) => state.setSelected);
    return createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          select('visible', true);
          select('hidden', true);
        },
      },
      'Select accounts',
    );
  }
  function Page() {
    actions.parentRender();
    return createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(CloudAccountLoginDialog),
      createElement(AccountSelectionProvider, {
        children: [
          createElement(SelectAccounts, { key: 'select' }),
          createElement(CloudAccountTransferMenu, {
            key: 'transfer',
            visibleAccountIds: ['visible'],
          }),
        ],
      }),
      createElement(AccountGridSibling),
    );
  }
  render(createElement(Page));
  return queryClient;
}

function openTransferMenu() {
  const trigger = screen.getByRole('button', { name: 'cloud.exportImport.transfer-menu' });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return trigger;
}

describe('account dialog state ownership', () => {
  it('exports only the visible part of the selected accounts', async () => {
    actions.exportCloudAccounts.mockResolvedValueOnce({ status: 'saved' });
    renderDialogs();
    await userEvent.click(screen.getByRole('button', { name: 'Select accounts' }));
    openTransferMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'cloud.exportImport.export-selected' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('cloud.exportImport.selected-count');
    await userEvent.click(screen.getByRole('button', { name: 'cloud.exportImport.stripTokens' }));
    expect(actions.exportCloudAccounts).toHaveBeenCalledExactlyOnceWith(
      { stripTokens: true, accountIds: ['visible'] },
      expect.anything(),
    );
  });
  async function openLogin() {
    await userEvent.click(screen.getByRole('button', { name: 'cloud.addAccount' }));
    const open = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'cloud.authDialog.openLogin',
    });
    await waitFor(() => expect(open.disabled).toBe(false));
    return open;
  }

  it('waits for copy before preparing and reuses the same session when opening', async () => {
    renderDialogs();
    const open = await openLogin();
    expect(actions.prepareOAuthSession).not.toHaveBeenCalled();
    expect(actions.openOAuthSession).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'cloud.add-flow.copy-link' }));
    expect(actions.copyOAuthSessionLink).toHaveBeenCalledExactlyOnceWith('session-1');
    expect(await screen.findByText('cloud.add-flow.link-copied')).toBeTruthy();
    await userEvent.click(open);
    expect(actions.prepareOAuthSession).toHaveBeenCalledExactlyOnceWith('active-client');
    expect(actions.openOAuthSession).toHaveBeenCalledExactlyOnceWith('session-1');
  });

  it('discards an expired link and stale manual input before copying a fresh link', async () => {
    const login = Promise.withResolvers<void>();
    actions.waitForOAuthSession.mockReturnValueOnce(login.promise);
    renderDialogs();
    const open = await openLogin();
    expect(actions.prepareOAuthSession).not.toHaveBeenCalled();
    await userEvent.click(open);
    await userEvent.click(screen.getByText('cloud.authDialog.manual-sign-in'));
    const input = screen.getByLabelText<HTMLInputElement>('cloud.add-flow.callback-label');
    fireEvent.change(input, { target: { value: 'stale' } });
    await act(async () => login.reject({ data: { loginCode: 'login-timeout' } }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'cloud.toast.addFailed.codes.login-timeout',
    );
    expect(input.value).toBe('');
    expect(input.disabled).toBe(true);
    expect(actions.prepareOAuthSession).toHaveBeenCalledTimes(1);
    actions.prepareOAuthSession.mockResolvedValueOnce({ sessionId: 'session-2' });
    await userEvent.click(screen.getByRole('button', { name: 'cloud.add-flow.copy-link' }));
    expect(actions.copyOAuthSessionLink).toHaveBeenCalledExactlyOnceWith('session-2');
    expect(actions.submitOAuthSessionCallback).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('cancels a late preparation without opening a browser after leaving the tab', async () => {
    const pending = Promise.withResolvers<{ sessionId: string }>();
    actions.prepareOAuthSession.mockReturnValueOnce(pending.promise);
    renderDialogs();
    await userEvent.click(await openLogin());
    await waitFor(() => expect(actions.prepareOAuthSession).toHaveBeenCalledOnce());
    await userEvent.click(screen.getByRole('tab', { name: 'cloud.add-flow.tabs.local' }));
    await act(async () => pending.resolve({ sessionId: 'late-session' }));
    await waitFor(() =>
      expect(actions.cancelOAuthSession).toHaveBeenCalledExactlyOnceWith('late-session'),
    );
    expect(actions.openOAuthSession).not.toHaveBeenCalled();
    expect(actions.waitForOAuthSession).not.toHaveBeenCalled();
  });

  it('keeps a rejected callback address and submits its state unchanged on retry', async () => {
    actions.submitOAuthSessionCallback.mockRejectedValueOnce({
      data: { loginCode: 'invalid-manual-input' },
    });
    renderDialogs();
    await userEvent.click(await openLogin());
    expect(actions.openOAuthSession).toHaveBeenCalledExactlyOnceWith('session-1');
    await userEvent.click(screen.getByText('cloud.authDialog.manual-sign-in'));
    const input = screen.getByLabelText<HTMLInputElement>('cloud.add-flow.callback-label');
    const pasted = 'http://127.0.0.1:1234/oauth-callback?code=4%2Fsynthetic&state=current';
    fireEvent.change(input, { target: { value: ` ${pasted} ` } });
    const submit = screen.getByRole('button', { name: 'cloud.add-flow.submit-callback' });
    await userEvent.click(submit);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'cloud.toast.addFailed.codes.invalid-manual-input',
    );
    expect(input.value).toBe(` ${pasted} `);
    expect(actions.submitOAuthSessionCallback).toHaveBeenCalledExactlyOnceWith('session-1', pasted);
    await userEvent.click(submit);
    await waitFor(() => expect(input.value).toBe(''));
    expect(actions.submitOAuthSessionCallback).toHaveBeenCalledTimes(2);
  });

  it('updates the account list after browser authorization without re-rendering the grid', async () => {
    const login = Promise.withResolvers<void>();
    actions.waitForOAuthSession.mockReturnValueOnce(login.promise);
    const client = renderDialogs();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await userEvent.click(await openLogin());
    await act(async () => login.resolve());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['cloudAccounts'] });
    expect(actions.toast).toHaveBeenCalledWith({
      title: 'cloud.toast.addSuccess',
      variant: 'success',
    });
    expect(actions.parentRender).toHaveBeenCalledOnce();
    expect(actions.siblingRender).toHaveBeenCalledOnce();
  });

  it('cancels when leaving the authorization tab and clears the callback on return', async () => {
    renderDialogs();
    await userEvent.click(await openLogin());
    await userEvent.click(screen.getByText('cloud.authDialog.manual-sign-in'));
    fireEvent.change(screen.getByLabelText('cloud.add-flow.callback-label'), {
      target: { value: 'synthetic-code' },
    });
    await userEvent.click(screen.getByRole('tab', { name: 'cloud.add-flow.tabs.local' }));
    await waitFor(() => expect(actions.cancelOAuthSession).toHaveBeenCalledWith('session-1'));
    expect(screen.queryByLabelText('cloud.add-flow.callback-label')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'cloud.add-flow.tabs.google' }));
    await userEvent.click(screen.getByText('cloud.authDialog.manual-sign-in'));
    expect(screen.getByLabelText<HTMLInputElement>('cloud.add-flow.callback-label').value).toBe('');
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'cloud.add-flow.submit-callback' })
        .disabled,
    ).toBe(true);
  });

  it.each(['added', 'skipped'] as const)(
    'closes the add dialog after a pasted credential is %s',
    async (status) => {
      actions.importCloudAccountRefreshToken.mockResolvedValueOnce({
        status,
        email: 'test@example.test',
      });
      renderDialogs();
      await openLogin();
      await userEvent.click(screen.getByRole('tab', { name: 'cloud.add-flow.tabs.credentials' }));
      fireEvent.change(screen.getByLabelText('cloud.add-flow.credentials.label'), {
        target: { value: 'synthetic-refresh-token' },
      });
      await userEvent.click(
        screen.getByRole('button', { name: 'cloud.add-flow.credentials.import' }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(actions.toast).toHaveBeenCalledWith({
        title: 'cloud.add-flow.credentials.result',
        variant: 'success',
      });
    },
  );

  it('validates the selected proxy and retains it when retrying failed imports', async () => {
    actions.importCloudAccountRefreshToken
      .mockResolvedValueOnce({ status: 'failed', reason: 'verification-failed' })
      .mockResolvedValueOnce({ status: 'added', email: 'test@example.test' });
    renderDialogs();
    await openLogin();
    await userEvent.click(screen.getByRole('tab', { name: 'cloud.add-flow.tabs.credentials' }));
    const route = screen.getByLabelText('cloud.card.network-proxy');
    const button = screen.getByRole<HTMLButtonElement>('button', {
      name: 'cloud.add-flow.credentials.import',
    });
    fireEvent.change(screen.getByLabelText('cloud.add-flow.credentials.label'), {
      target: { value: 'synthetic-grant' },
    });
    fireEvent.change(route, { target: { value: 'invalid' } });
    expect(button.disabled).toBe(true);
    const proxy = 'http://127.0.0.1:18082';
    fireEvent.change(route, { target: { value: proxy } });
    await userEvent.click(button);
    await userEvent.click(
      await screen.findByRole('button', { name: 'cloud.add-flow.credentials.retry' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(actions.importCloudAccountRefreshToken.mock.calls).toEqual([
      ['synthetic-grant', undefined, proxy],
      ['synthetic-grant', undefined, proxy],
    ]);
  });

  it('keeps partial results open and closes after retrying only failed rows', async () => {
    actions.importCloudAccountRefreshToken
      .mockResolvedValueOnce({ status: 'added', email: 'first@example.test' })
      .mockResolvedValueOnce({ status: 'failed', reason: 'verification-failed' })
      .mockResolvedValueOnce({ status: 'added', email: 'retry@example.test' });
    const client = renderDialogs();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await openLogin();
    await userEvent.click(screen.getByRole('tab', { name: 'cloud.add-flow.tabs.credentials' }));
    const input = screen.getByLabelText<HTMLTextAreaElement>('cloud.add-flow.credentials.label');
    const first = 'synthetic-refresh-first';
    const second = 'synthetic-refresh-second';
    fireEvent.change(input, { target: { value: [first, second, first].join('\n') } });
    await userEvent.click(
      screen.getByRole('button', { name: 'cloud.add-flow.credentials.import' }),
    );
    const retry = await screen.findByRole('button', { name: 'cloud.add-flow.credentials.retry' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(actions.toast).not.toHaveBeenCalled();
    await userEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(actions.importCloudAccountRefreshToken.mock.calls).toEqual([
      [first],
      [second],
      [second],
    ]);
    expect(input.value).toBe('');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['cloudAccounts'] });
  });

  it('stacks export dialog actions vertically with wrapping text and keeps initial focus on include', async () => {
    renderDialogs();
    openTransferMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'cloud.exportImport.exportTitle' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog.classList.contains('grid-cols-1')).toBe(true);
    expect(dialog.classList.contains('overflow-x-hidden')).toBe(true);

    const description = screen.getByText('cloud.exportImport.exportDesc');
    expect(description.classList.contains('break-words')).toBe(true);

    const includeButton = screen.getByRole('button', { name: 'cloud.exportImport.includeTokens' });
    const stripButton = screen.getByRole('button', { name: 'cloud.exportImport.stripTokens' });
    const footer = includeButton.parentElement;
    expect(footer).not.toBeNull();
    expect(stripButton.parentElement).toBe(footer);
    expect(footer?.classList.contains('flex-col')).toBe(true);
    expect(footer?.classList.contains('sm:flex-col')).toBe(true);
    expect(footer?.classList.contains('sm:flex-row')).toBe(false);
    expect(Array.from(footer?.querySelectorAll('button') ?? [])).toEqual([
      includeButton,
      stripButton,
    ]);

    await waitFor(() => expect(document.activeElement).toBe(includeButton));

    for (const button of [includeButton, stripButton]) {
      expect(button.classList.contains('w-full')).toBe(true);
      expect(button.classList.contains('min-w-0')).toBe(true);
      expect(button.classList.contains('whitespace-normal')).toBe(true);
      expect(button.classList.contains('break-words')).toBe(true);
      expect(button.classList.contains('h-auto')).toBe(true);
      expect(button.classList.contains('min-h-9')).toBe(true);
      expect(button.classList.contains('whitespace-nowrap')).toBe(false);
      expect(button.classList.contains('sm:flex-1')).toBe(false);
      expect(button.classList.contains('h-9')).toBe(false);
    }

    expect(actions.exportCloudAccounts).not.toHaveBeenCalled();
  });

  it('retains the export dialog on cancellation and preserves both export options', async () => {
    actions.exportCloudAccounts
      .mockResolvedValueOnce({ status: 'cancelled' })
      .mockResolvedValueOnce({ status: 'saved' });
    renderDialogs();
    const trigger = openTransferMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'cloud.exportImport.exportTitle' }));
    fireEvent.click(screen.getByRole('button', { name: 'cloud.exportImport.includeTokens' }));
    await waitFor(() =>
      expect(actions.exportCloudAccounts).toHaveBeenCalledWith(
        { stripTokens: false },
        expect.anything(),
      ),
    );
    const strip = screen.getByRole('button', { name: 'cloud.exportImport.stripTokens' });
    await waitFor(() => expect((strip as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(strip);
    await waitFor(() => expect(screen.queryByText('cloud.exportImport.exportTitle')).toBeNull());
    expect(actions.exportCloudAccounts).toHaveBeenLastCalledWith(
      { stripTokens: true },
      expect.anything(),
    );
    expect(actions.toast).toHaveBeenCalledWith({ title: 'cloud.exportImport.exportSuccess' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(actions.siblingRender).toHaveBeenCalledOnce();
  });

  it('imports through the existing query mutation and reports partial failures', async () => {
    const summary = {
      status: 'imported',
      imported: 1,
      updated: 0,
      skipped: 0,
      failed: 1,
      errors: [{ email: 'test@example.com', code: 'tokens-missing' }],
    };
    actions.importCloudAccounts.mockResolvedValue(summary);
    const client = renderDialogs();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    openTransferMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'cloud.exportImport.import-from-file' }));
    const buttons = screen.getAllByRole('button', { name: 'cloud.exportImport.import' });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(screen.queryByText('cloud.exportImport.importTitle')).toBeNull());
    expect(actions.importCloudAccounts).toHaveBeenCalledWith(
      { strategy: 'merge', operationId: expect.any(String) },
      expect.anything(),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['cloudAccounts'] });
    expect(actions.toast).toHaveBeenCalledWith({ title: 'cloud.exportImport.importSuccess' });
    expect(actions.toast).toHaveBeenCalledWith({
      title: 'cloud.exportImport.importErrors',
      description: 'test@example.com: cloud.exportImport.file-errors.tokens-missing',
      variant: 'destructive',
    });
  });

  it('opens local discovery from the keyboard and restores focus after closing it', async () => {
    actions.previewLocalImport.mockReturnValue(new Promise(() => {}));
    renderDialogs();
    expect(screen.queryByRole('button', { name: 'cloud.localImport.trigger' })).toBeNull();
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'cloud.exportImport.transfer-menu' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    const item = await screen.findByRole('menuitem', { name: 'cloud.localImport.trigger' });
    await waitFor(() => expect(document.activeElement).toBe(item));
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog', { name: 'cloud.localImport.title' });
    expect(actions.previewLocalImport).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
