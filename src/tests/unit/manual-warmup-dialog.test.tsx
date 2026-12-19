import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ManualWarmupDialog } from '@/modules/cloud-account/components/ManualWarmupDialog';

const warmup = vi.hoisted(() => vi.fn());
vi.mock('@/ipc/manager', () => ({ ipc: { client: { cloud: { manualWarmup: warmup } } } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
it('requires confirmation and shows the result only after completion', async () => {
  const task = Promise.withResolvers<{ succeeded: number; failed: number }>();
  warmup.mockReturnValue(task.promise);
  render(<ManualWarmupDialog accountId="one" email="synthetic@example.org" />);
  fireEvent.click(screen.getByRole('button', { name: 'cloud.card.warm-now' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('cloud.card.warm-cost')).toBeTruthy();
  expect(warmup).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'cloud.card.warm-now' }));
  expect(warmup).toHaveBeenCalledExactlyOnceWith({ accountId: 'one' });
  expect(dialog.getByRole('status').textContent).toBe('');
  task.resolve({ succeeded: 1, failed: 1 });
  expect(await dialog.findByText('cloud.card.warm-result')).toBeTruthy();
});
