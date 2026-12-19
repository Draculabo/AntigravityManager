// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ManualUpdateNotification } from '@/modules/app-shell/components/ManualUpdateNotification';

const mocks = vi.hoisted(() => ({ releaseNotes: vi.fn(), subscribe: vi.fn() }));
vi.mock('@/ipc/manager', () => ({
  ipc: { client: { app: { releaseNotes: mocks.releaseNotes } } },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('opens update details as a modal and restores the background after dismissal', async () => {
  let notify!: (update: ManualUpdateInfo) => void;
  mocks.subscribe.mockImplementation((callback: typeof notify) => {
    notify = callback;
    return () => {};
  });
  vi.stubGlobal('electron', undefined);
  Object.defineProperty(window, 'electron', {
    configurable: true,
    value: { onManualUpdateAvailable: mocks.subscribe },
  });
  mocks.releaseNotes.mockResolvedValue({ status: 'empty', publishedAt: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={client}>
      <button>add account</button>
      <ManualUpdateNotification />
    </QueryClientProvider>,
  );
  act(() =>
    notify({
      source: 'manual',
      version: '99.0',
      tagName: 'v99.0',
      releaseName: 'Version 99',
      releaseUrl: 'https://example.invalid',
      platform: 'win32',
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'update.release-notes.view' }));
  const dialog = await screen.findByRole('dialog');
  expect(container.contains(dialog)).toBe(false);
  expect(document.body.style.pointerEvents).toBe('none');
  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.body.style.pointerEvents).not.toBe('none');
  client.clear();
});
