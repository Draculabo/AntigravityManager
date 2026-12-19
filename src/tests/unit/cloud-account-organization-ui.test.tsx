import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CloudAccountOrganization } from '@/modules/cloud-account/components/CloudAccountOrganization';
import {
  AccountSelectionProvider,
  useAccountSelection,
} from '@/modules/cloud-account/stores/AccountSelectionProvider';

const write = vi.hoisted(() => vi.fn());
vi.mock('@/modules/cloud-account/actions/cloud', () => ({
  updateCloudAccountOrganization: write,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function Setting({ ids }: { ids: string[] }) {
  const toggleVisible = useAccountSelection((state) => state.toggleVisible);
  return (
    <>
      <button type="button" onClick={() => toggleVisible(ids)}>
        Select fixtures
      </button>
      <CloudAccountOrganization
        accounts={[
          {
            id: 'one',
            email: 'one@example.test',
            organization: { group: 'Work', tags: ['Primary'] },
          },
          { id: 'two', email: 'two@example.test' },
          { id: 'hidden', email: 'hidden@example.test' },
        ]}
        visibleAccountIds={['one', 'two']}
        group={null}
        tag={null}
        onFilterChange={() => {}}
      />
    </>
  );
}

it.each([
  {
    ids: ['one', 'hidden'],
    expected: {
      accountIds: ['one'],
      alias: 'Work desk',
      group: 'Backup',
      tags: ['Primary', 'Priority'],
    },
  },
  { ids: ['one', 'two', 'hidden'], expected: { accountIds: ['one', 'two'], group: 'Backup' } },
])(
  'edits only the visible selection, preserving tags during group edits',
  async ({ ids, expected }) => {
    write.mockReset().mockResolvedValue({ success: true });
    const client = new QueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <AccountSelectionProvider>
          <Setting ids={ids} />
        </AccountSelectionProvider>
      </QueryClientProvider>,
    );
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Select fixtures' }));
      const trigger = screen.getByRole('button', { name: 'cloud.organization.edit' });
      trigger.focus();
      fireEvent.click(trigger);
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(write).not.toHaveBeenCalled();
      fireEvent.click(trigger);
      fireEvent.change(screen.getByLabelText('cloud.organization.group'), {
        target: { value: 'Backup' },
      });
      const tags = screen.queryByLabelText('cloud.organization.tags');
      if ('tags' in expected) {
        fireEvent.change(screen.getByLabelText('cloud.organization.alias'), {
          target: { value: 'Work desk' },
        });
        expect(tags).not.toBeNull();
        if (tags) {
          fireEvent.change(tags, { target: { value: 'Primary, Priority' } });
        }
      } else {
        expect(tags).toBeNull();
        expect(screen.queryByLabelText('cloud.organization.alias')).toBeNull();
      }
      fireEvent.click(screen.getByRole('button', { name: 'cloud.organization.save' }));
      await waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(expected));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(trigger));
    } finally {
      view.unmount();
      client.clear();
    }
  },
);
