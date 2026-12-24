// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeleteCloudAccountDialog } from '@/modules/cloud-account/components/DeleteCloudAccountDialog';
import type { OrganizedCloudAccountView } from '@/modules/cloud-account/cloud-account-organization.schema';

vi.mock('react-i18next', async () => {
  const { createInstance } = await import('i18next');
  const { default: en } = await import('@/localization/en');
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
  return { useTranslation: () => ({ t: i18n.t }) };
});

afterEach(cleanup);

const sampleAccount: OrganizedCloudAccountView = {
  id: 'acc-del-1',
  provider: 'google',
  email: 'dev@example.test',
  name: 'Dev Account',
  status: 'active',
  created_at: 1,
  last_used: 1,
  proxy_configured: false,
  organization: {
    alias: 'Primary Dev',
    group: 'Core Team',
    tags: ['ide'],
  },
};

describe('DeleteCloudAccountDialog', () => {
  it('displays account identity, focuses Cancel by default, and closes without deleting', () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <DeleteCloudAccountDialog
        account={sampleAccount}
        open={true}
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText('Dev Account')).toBeInTheDocument();
    expect(screen.getByText('dev@example.test')).toBeInTheDocument();
    expect(screen.getByText('Primary Dev · Core Team')).toBeInTheDocument();

    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(cancelButton).toHaveFocus();
    fireEvent.click(cancelButton);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('calls onConfirm with the target account id when confirmed', () => {
    const onConfirm = vi.fn();

    render(
      <DeleteCloudAccountDialog
        account={sampleAccount}
        open={true}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('acc-del-1');
  });

  it('disables actions and prevents closing while deletion is pending', () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <DeleteCloudAccountDialog
        account={sampleAccount}
        open={true}
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
        isDeleting={true}
      />,
    );

    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    const confirmButton = screen.getByRole('button', { name: 'Delete Account' });
    expect(cancelButton).toBeDisabled();
    expect(confirmButton).toBeDisabled();
    expect(confirmButton).toHaveAttribute('aria-busy', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
