import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AutoSwitchAccountScopeSettings } from '@/modules/cloud-account/components/AutoSwitchAccountScopeSettings';

const { read, save } = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
vi.mock('@/modules/cloud-account/actions/cloud', () => ({
  getAutoSwitchScope: read,
  setAutoSwitchScope: save,
}));
vi.mock('@/modules/cloud-account/hooks/useCloudAccounts', () => ({
  useCloudAccounts: () => ({
    data: [
      { id: 'one', email: 'one@example.test' },
      { id: 'two', email: 'two@example.test' },
    ],
  }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('saves the chosen accounts and restores the all-accounts policy explicitly', async () => {
  read.mockResolvedValue({ mode: 'all' });
  save.mockResolvedValue({ success: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <AutoSwitchAccountScopeSettings />
    </QueryClientProvider>,
  );
  try {
    const onlySelected = await screen.findByRole('checkbox', {
      name: 'cloud.auto-switch-scope.selected-only',
    });
    fireEvent.click(onlySelected);
    expect(screen.getByText('cloud.auto-switch-scope.none')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'two@example.test' }));
    fireEvent.click(screen.getByRole('button', { name: 'settings.save' }));
    await waitFor(() =>
      expect(save).toHaveBeenNthCalledWith(
        1,
        { mode: 'selected', accountIds: ['two'] },
        expect.anything(),
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'settings.save' }).disabled,
      ).toBe(true),
    );
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'cloud.auto-switch-scope.selected-only' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'settings.save' }));
    await waitFor(() =>
      expect(save).toHaveBeenNthCalledWith(2, { mode: 'all' }, expect.anything()),
    );
  } finally {
    view.unmount();
    client.clear();
  }
});
