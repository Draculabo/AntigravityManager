import { createElement, type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AccountSelectionProvider,
  useAccountSelectionStore,
} from '@/modules/cloud-account/stores/AccountSelectionProvider';
import { useCloudAccountBatchActions } from '@/modules/cloud-account/hooks/useCloudAccountBatchActions';
import { useDeleteCloudAccount } from '@/modules/cloud-account/hooks/useCloudAccounts';

const mocks = vi.hoisted(() => ({
  refreshAccountQuota: vi.fn(),
  deleteCloudAccount: vi.fn(),
  setAccountRouting: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@/modules/cloud-account/actions/cloud', () => mocks);
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: object) => (options ? `${key}:${JSON.stringify(options)}` : key),
  }),
}));
vi.mock('@/shared/utils/errorMessages', () => ({
  getLocalizedErrorMessage: (error: Error) => error.message,
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function renderBatchActions() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  clients.push(client);
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client },
      createElement(AccountSelectionProvider, null, children),
    );
  }
  const rendered = renderHook(
    () => {
      const store = useAccountSelectionStore();
      const deleteMutation = useDeleteCloudAccount();
      return {
        store,
        ...useCloudAccountBatchActions({
          visibleAccountIds: ['visible-1', 'visible-2'],
          deleteMutation,
        }),
      };
    },
    { wrapper: Wrapper },
  );
  return { ...rendered, client };
}

describe('batch account actions', () => {
  it('invalidates once after the whole refresh without replacing newer or deleted records', async () => {
    let finishRefresh!: (value: { id: string }) => void;
    mocks.refreshAccountQuota
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
      )
      .mockRejectedValueOnce(new Error('Request failed'));
    const { result, client } = renderBatchActions();
    const key = ['cloudAccounts'];
    client.setQueryData(key, [{ id: 'visible-1' }, { id: 'visible-2' }]);
    const invalidations: string[] = [];
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'invalidate') {
        invalidations.push(event.query.queryHash);
      }
    });
    try {
      act(() => {
        result.current.store.getState().setSelected('visible-1', true);
        result.current.store.getState().setSelected('visible-2', true);
      });
      const pending = result.current.refreshSelectedAccounts();
      const latest = [{ id: 'visible-2', is_active_ide: true }];
      client.setQueryData(key, latest);
      expect(invalidations).toEqual([]);
      await act(async () => {
        finishRefresh({ id: 'visible-1' });
        await pending;
      });
      expect(invalidations).toHaveLength(1);
      expect(client.getQueryData(key)).toEqual(latest);
      expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'warning' }));
    } finally {
      unsubscribe();
    }
  });

  it('reports an entirely failed refresh after the batch completes', async () => {
    mocks.refreshAccountQuota.mockRejectedValue(new Error('Request failed'));
    const { result } = renderBatchActions();
    act(() => {
      result.current.store.getState().setSelected('visible-1', true);
      result.current.store.getState().setSelected('visible-2', true);
    });
    await act(async () => result.current.refreshSelectedAccounts());
    expect(mocks.toast).toHaveBeenCalledWith({
      title: 'cloud.toast.batchRefreshPartial.title',
      description:
        'cloud.toast.batchRefreshPartial.description:{"successful":0,"failed":2} Request failed',
      variant: 'destructive',
    });
  });

  it('reads the latest visible selection at click time and reports refresh failures', async () => {
    mocks.refreshAccountQuota
      .mockRejectedValueOnce(new Error('Request failed'))
      .mockResolvedValueOnce({ id: 'visible-1' });
    const { result } = renderBatchActions();
    const refresh = result.current.refreshSelectedAccounts;
    act(() => {
      result.current.store.getState().setSelected('hidden', true);
      result.current.store.getState().setSelected('visible-2', true);
      result.current.store.getState().setSelected('visible-1', true);
    });
    await act(async () => refresh());
    expect(mocks.refreshAccountQuota.mock.calls.map(([input]) => input)).toEqual([
      { accountId: 'visible-2' },
      { accountId: 'visible-1' },
    ]);
    expect(mocks.toast).toHaveBeenCalledWith({
      title: 'cloud.toast.batchRefreshPartial.title',
      description:
        'cloud.toast.batchRefreshPartial.description:{"successful":1,"failed":1} Request failed',
      variant: 'warning',
    });
    expect(Array.from(result.current.store.getState().selectedIds)).toEqual([]);
  });

  it('deletes the confirmed snapshot, then clears the selection', async () => {
    mocks.deleteCloudAccount.mockResolvedValue(undefined);
    const { result } = renderBatchActions();
    const remove = result.current.deleteSelectedAccounts;
    act(() => {
      result.current.store.getState().setSelected('hidden', true);
      result.current.store.getState().setSelected('visible-2', true);
    });
    await act(async () => remove(['visible-1']));
    expect(mocks.deleteCloudAccount.mock.calls.map(([input]) => input)).toEqual([
      { accountId: 'visible-1' },
    ]);
    expect(mocks.toast).toHaveBeenCalledWith({
      title: 'cloud.toast.deleted',
      description: 'cloud.toast.batchDeleteSuccess:{"count":1}',
      variant: 'success',
    });
    expect(Array.from(result.current.store.getState().selectedIds)).toEqual([]);
  });

  it('sends enable-only updates and leaves failed and unrelated accounts selected for retry', async () => {
    mocks.setAccountRouting
      .mockRejectedValueOnce(new Error('Storage error'))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Account missing'))
      .mockResolvedValue(undefined);
    const { result } = renderBatchActions();
    const failed = { id: 'visible-1', email: 'first@example.com' };
    const successful = { id: 'visible-2', email: 'second@example.com' };
    const alsoFailed = { id: 'visible-3', email: 'third@example.com' };
    act(() => {
      for (const id of ['hidden', failed.id, successful.id, alsoFailed.id, 'unrelated']) {
        result.current.store.getState().setSelected(id, true);
      }
    });
    await act(async () => {
      expect(
        await result.current.setSelectedProxyEnabled([failed, successful, alsoFailed], true),
      ).toEqual({
        successful: 1,
        failures: [
          { ...failed, message: 'Storage error' },
          { ...alsoFailed, message: 'Account missing' },
        ],
      });
    });
    expect(mocks.setAccountRouting.mock.calls.map(([input]) => input)).toEqual([
      { accountId: 'visible-1', proxyEnabled: true },
      { accountId: 'visible-2', proxyEnabled: true },
      { accountId: 'visible-3', proxyEnabled: true },
    ]);
    expect(Array.from(result.current.store.getState().selectedIds)).toEqual([
      'hidden',
      failed.id,
      alsoFailed.id,
      'unrelated',
    ]);

    await act(async () => {
      expect(await result.current.setSelectedProxyEnabled([failed, alsoFailed], true)).toEqual({
        successful: 2,
        failures: [],
      });
    });
    expect(Array.from(result.current.store.getState().selectedIds)).toEqual([
      'hidden',
      'unrelated',
    ]);
  });
});
