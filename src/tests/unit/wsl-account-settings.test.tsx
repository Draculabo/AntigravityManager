// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WslAccountSync } from '@/modules/config/components/WslAccountSync';

const api = vi.hoisted(() => ({
  readAcp: vi.fn<() => Promise<string | null>>(async () => null),
  saveAcp: vi.fn<(value: string | null) => Promise<string | null>>(),
  read: vi.fn<() => Promise<string[]>>(),
  save: vi.fn<(targets: string[]) => Promise<string[]>>(),
}));
vi.mock('@/ipc/manager', () => ({ ipc: { client: { config: { wsl: api } } } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

it('rejects invalid pairs, respects cancelled consent and allows clearing the saved list', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  let stored = ['Ubuntu:alex'];
  api.read.mockImplementation(async () => stored);
  api.save.mockResolvedValueOnce(stored).mockImplementation(async (value) => {
    stored = value;
    return stored;
  });
  render(
    <QueryClientProvider client={client}>
      <WslAccountSync />
    </QueryClientProvider>,
  );
  const input = await screen.findByDisplayValue('Ubuntu:alex');
  const button = screen.getByRole('button', { name: 'settings.account.wsl-save' });
  const enter = (value: string) => fireEvent.change(input, { target: { value } });
  enter('Ubuntu:alex, ubuntu:alex');
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(button);
  expect(api.save).not.toHaveBeenCalled();
  enter('Debian:dev');
  fireEvent.click(button);
  await screen.findByDisplayValue('Ubuntu:alex');
  enter('Debian:dev, Ubuntu:alex');
  fireEvent.click(button);
  await waitFor(() =>
    expect(button.hasAttribute('disabled') && !input.hasAttribute('disabled')).toBe(true),
  );
  expect(stored).toEqual(['Debian:dev', 'Ubuntu:alex']);
  enter('');
  fireEvent.click(button);
  await waitFor(() => expect(stored).toEqual([]));
  expect(api.save.mock.calls).toEqual([[['Debian:dev']], [['Debian:dev', 'Ubuntu:alex']], [[]]]);
  client.clear();
});

it('requires one dedicated ACP user and respects cancelled consent and clearing', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  let stored: string | null = null;
  api.read.mockResolvedValue(['Ubuntu:alex']);
  api.save.mockClear();
  api.readAcp.mockImplementation(async () => stored);
  api.saveAcp.mockResolvedValueOnce(null).mockImplementation(async (value) => {
    stored = value;
    return value;
  });
  render(
    <QueryClientProvider client={client}>
      <WslAccountSync />
    </QueryClientProvider>,
  );
  const input = screen.getByLabelText('settings.account.wsl-acp-title');
  const save = screen.getByRole('button', { name: 'settings.account.wsl-acp-save' });
  await waitFor(() => expect(input.hasAttribute('disabled')).toBe(false));
  function enter(value: string) {
    fireEvent.change(input, { target: { value } });
    fireEvent.click(save);
  }
  enter('Ubuntu:root');
  enter('Ubuntu:one, Debian:two');
  expect(api.saveAcp).not.toHaveBeenCalled();
  enter('Ubuntu:worker');
  await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('false'));
  await screen.findByDisplayValue('');
  enter('Ubuntu:worker');
  await waitFor(() => expect(stored).toBe('Ubuntu:worker'));
  await waitFor(() => expect(input.hasAttribute('disabled')).toBe(false));
  enter('');
  await waitFor(() => expect(stored).toBeNull());
  expect(api.saveAcp.mock.calls).toEqual([['Ubuntu:worker'], ['Ubuntu:worker'], [null]]);
  expect(api.save).not.toHaveBeenCalled();
  client.clear();
});
