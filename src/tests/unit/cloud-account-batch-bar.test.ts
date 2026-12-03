// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudAccountBatchActionBar } from '@/modules/cloud-account/components/CloudAccountBatchActionBar';
import type { BatchProxyResult } from '@/modules/cloud-account/hooks/useCloudAccountBatchActions';
import {
  AccountSelectionProvider,
  useAccountSelectionStore,
} from '@/modules/cloud-account/stores/AccountSelectionProvider';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number; successful?: number; failed?: number }) => {
      if (options?.successful !== undefined) {
        return `${key}:${options.successful}:${options.failed}`;
      }
      return options?.count === undefined ? key : `${key}:${options.count}`;
    },
  }),
}));
afterEach(cleanup);

function renderBar(
  remove: (ids: string[]) => Promise<void>,
  refresh = vi.fn().mockResolvedValue(undefined),
  setProxy = vi.fn(),
  visibleAccounts = [{ id: 'visible', email: 'visible@example.com' }],
) {
  function Page() {
    const store = useAccountSelectionStore();
    return createElement(
      'main',
      null,
      createElement(
        'button',
        {
          onClick: () => {
            for (const { id } of visibleAccounts) {
              store.getState().setSelected(id, true);
            }
            store.getState().setSelected('hidden', true);
          },
        },
        'Select accounts',
      ),
      createElement(CloudAccountBatchActionBar, {
        visibleAccounts,
        onDeleteSelected: remove,
        onRefreshSelected: refresh,
        onSetProxyEnabled: setProxy,
      }),
    );
  }
  render(createElement(AccountSelectionProvider, null, createElement(Page)));
  fireEvent.click(screen.getByRole('button', { name: 'Select accounts' }));
}

describe('batch account toolbar', () => {
  it('requires confirmation, preserves selection on cancellation and returns focus', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    renderBar(remove);
    const trigger = screen.getByRole('button', { name: 'cloud.batch.delete' });
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog').textContent).toContain('cloud.batch.confirmDelete:1');
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'cloud.batch.cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('cloud.batch.selected:1')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('sends only the visible snapshot once while deletion is pending', async () => {
    const pending = Promise.withResolvers<void>();
    const remove = vi.fn().mockReturnValue(pending.promise);
    renderBar(remove);
    fireEvent.click(screen.getByRole('button', { name: 'cloud.batch.delete' }));
    const confirm = screen.getAllByRole('button', { name: 'cloud.batch.delete' }).at(-1)!;
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(remove.mock.calls).toEqual([[['visible']]]);
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    pending.resolve();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('confirms the visible proxy selection and keeps every failed account visible after completion', async () => {
    const pending = Promise.withResolvers<BatchProxyResult>();
    const remove = vi.fn();
    const refresh = vi.fn();
    const setProxy = vi.fn().mockReturnValue(pending.promise);
    const first = { id: 'first', email: 'first@example.com' };
    const second = { id: 'second', email: 'second@example.com' };
    renderBar(remove, refresh, setProxy, [first, second]);

    const enable = screen.getByRole('button', { name: 'cloud.batch.enable-proxy' });
    const disable = screen.getByRole('button', { name: 'cloud.batch.disable-proxy' });
    const refreshButton = screen.getByRole('button', { name: 'cloud.batch.refresh' });
    const deleteButton = screen.getByRole('button', { name: 'cloud.batch.delete' });
    fireEvent.click(enable);
    expect(screen.getByRole('dialog', { name: 'cloud.batch.enable-proxy-title:2' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'cloud.batch.cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(enable));
    expect(setProxy).not.toHaveBeenCalled();

    fireEvent.click(disable);
    const dialog = screen.getByRole('dialog', { name: 'cloud.batch.disable-proxy-title:2' });
    const confirm = within(dialog).getByRole('button', { name: 'cloud.batch.disable-proxy' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.click(refreshButton);
    fireEvent.click(deleteButton);
    expect(setProxy.mock.calls).toEqual([[[first, second], false]]);
    expect(
      [confirm, enable, disable, refreshButton, deleteButton].every((button) =>
        button.hasAttribute('disabled'),
      ),
    ).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();

    pending.resolve({
      successful: 0,
      failures: [
        { ...first, message: 'Storage error' },
        { ...second, message: 'Account missing' },
      ],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('status').textContent).toBe('cloud.batch.proxy-result:0:2');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'first@example.com Storage error',
      'second@example.com Account missing',
    ]);
    expect(screen.getByText('cloud.batch.selected:2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'cloud.batch.dismiss-proxy-result' }));
    expect(screen.queryByRole('list')).toBeNull();
  });
});
