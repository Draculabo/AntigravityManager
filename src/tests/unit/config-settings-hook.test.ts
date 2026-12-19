import type { ReactNode } from 'react';
import { createElement } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppConfig } from '@/modules/config/hooks/useAppConfig';
import { serviceConfigPlaceholder } from '@/modules/config/settings-change';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import {
  DesktopPreferencesSchema,
  type ServiceConfigUpdate,
} from '@/modules/config/service-config.schema';
import { DEFAULT_CLOUD_ACCOUNT_ALERT_POLICY } from '@/modules/cloud-account/services/cloud-account-alert-policy.schema';

const api = vi.hoisted(() => ({
  readService: vi.fn(),
  updateService: vi.fn(),
  readDesktop: vi.fn(),
  saveDesktop: vi.fn(),
  readPolicy: vi.fn(),
  updatePolicy: vi.fn(),
  toast: vi.fn(),
  translate: (key: string, fallback?: string) => fallback ?? key,
}));
vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      config: {
        service: { read: api.readService, update: api.updateService },
        desktop: { load: api.readDesktop, save: api.saveDesktop },
        accountAlertPolicy: { read: api.readPolicy, update: api.updatePolicy },
      },
    },
  },
}));
vi.mock('@/components/ui/use-toast', () => ({ toast: api.toast }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: api.translate }) }));

beforeEach(() => {
  vi.clearAllMocks();
  const preferences = DesktopPreferencesSchema.strip().parse(DEFAULT_APP_CONFIG);
  api.readDesktop.mockResolvedValue(preferences);
  api.saveDesktop.mockImplementation(async (patch) => ({ ...preferences, ...patch }));
  api.readService.mockResolvedValue(serviceConfigPlaceholder());
  api.readPolicy.mockResolvedValue(DEFAULT_CLOUD_ACCOUNT_ALERT_POLICY);
});
afterEach(cleanup);

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return { ...renderHook(() => useAppConfig(), { wrapper }), client };
}

describe('service settings in the renderer', () => {
  it('keeps a committed proxy change visible when an older cross-page read finishes late', async () => {
    const { result, client } = mount();
    await waitFor(() => expect(result.current.serviceAvailable).toBe(true));
    const before = serviceConfigPlaceholder();
    const snapshot = { ...before, proxy: { ...before.proxy, generation_timeout: 75 } };
    api.updateService.mockResolvedValueOnce({ state: 'applied', snapshot });
    let finish!: (value: typeof before) => void;
    const late = new Promise<typeof before>((resolve) => {
      finish = resolve;
    });
    api.readService.mockReturnValueOnce(late);
    const reading = client.refetchQueries({ queryKey: ['serviceConfig'], exact: true });
    await waitFor(() => expect(api.readService).toHaveBeenCalledTimes(2));
    await act(async () => {
      await result.current.saveConfig({ ...result.current.config!, proxy: snapshot.proxy });
      finish(before);
      await reading;
    });
    expect(client.getQueryData(['serviceConfig'])).toEqual(snapshot);
    await waitFor(() => expect(result.current.config?.proxy.generation_timeout).toBe(75));
  });

  it('saves the generation deadline without overwriting the maintenance timeout', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.serviceAvailable).toBe(true));
    const before = serviceConfigPlaceholder();
    api.updateService.mockImplementation(async (patch: ServiceConfigUpdate) => ({
      state: 'applied',
      snapshot: { ...before, proxy: { ...before.proxy, ...patch.proxy } },
    }));
    await act(async () => {
      await result.current.saveConfig({
        ...result.current.config!,
        proxy: { ...result.current.config!.proxy, generation_timeout: 75 },
      });
    });
    expect(api.updateService).toHaveBeenCalledExactlyOnceWith({
      expectedProxy: { generation_timeout: before.proxy.generation_timeout },
      proxy: { generation_timeout: 75 },
    });
    expect(result.current.config?.proxy).toMatchObject({
      generation_timeout: 75,
      request_timeout: before.proxy.request_timeout,
    });
  });

  it('edits desktop preferences when service configuration and policy reads are unavailable', async () => {
    api.readService.mockRejectedValue(
      new Error('Settings are unavailable right now. Please try again.'),
    );
    api.readPolicy.mockRejectedValue(
      new Error('Settings are unavailable right now. Please try again.'),
    );
    const { result } = mount();
    await waitFor(() => expect(result.current.config).toBeDefined());
    await waitFor(() => expect(result.current.serviceLoading).toBe(false));
    expect(result.current.serviceAvailable).toBe(false);
    await act(async () => {
      await result.current.saveConfig({ ...result.current.config!, theme: 'light' });
    });
    expect(api.saveDesktop).toHaveBeenCalledExactlyOnceWith({ theme: 'light' });
    expect(api.updateService).not.toHaveBeenCalled();
    expect(api.updatePolicy).not.toHaveBeenCalled();
    expect(result.current.config?.theme).toBe('light');
  });

  it('sends only the intended patch when another service setting changes during debounce', async () => {
    const { result, client } = mount();
    await waitFor(() => expect(result.current.serviceAvailable).toBe(true));
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.saveConfig({
        ...result.current.config!,
        proxy: { ...result.current.config!.proxy, request_timeout: 111 },
      });
    });
    const otherUpdate = {
      ...serviceConfigPlaceholder(),
      proxy: { ...serviceConfigPlaceholder().proxy, max_wait_seconds: 77 },
    };
    act(() => {
      client.setQueryData(['serviceConfig'], otherUpdate);
    });
    api.updateService.mockImplementation(async (patch: ServiceConfigUpdate) => ({
      state: 'restart-required',
      snapshot: { ...otherUpdate, proxy: { ...otherUpdate.proxy, ...patch.proxy } },
    }));
    await act(async () => {
      await pending;
    });
    expect(api.updateService).toHaveBeenCalledExactlyOnceWith({
      expectedProxy: { request_timeout: otherUpdate.proxy.request_timeout },
      proxy: { request_timeout: 111 },
    });
    expect(api.saveDesktop).not.toHaveBeenCalled();
    expect(result.current.config?.proxy).toMatchObject({
      request_timeout: 111,
      max_wait_seconds: 77,
    });
    expect(api.toast).toHaveBeenLastCalledWith({
      title: 'settings.service-restart-required',
      description: undefined,
    });
    expect(result.current.hasUnsavedChanges).toBe(false);
  });

  it('keeps the first baseline during debounce and retains a conflicting draft', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.serviceAvailable).toBe(true));
    const original = result.current.config!.proxy.port;
    api.updateService.mockRejectedValue({ data: { configCode: 'conflict' } });
    const save = (port: number) =>
      result.current.saveConfig({
        ...result.current.config!,
        proxy: { ...result.current.config!.proxy, port },
      });
    let first!: Promise<void>;
    act(() => {
      first = save(8121);
    });
    await act(async () => {
      const outcomes = await Promise.allSettled([first, save(8122)]);
      expect(outcomes.map((item) => item.status)).toEqual(['rejected', 'rejected']);
    });
    expect(api.updateService).toHaveBeenCalledExactlyOnceWith({
      expectedProxy: { port: original },
      proxy: { port: 8122 },
    });
    expect(result.current.hasUnsavedChanges).toBe(true);
    expect(result.current.config?.proxy.port).toBe(8122);
    expect(api.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        description: 'settings.service-conflict',
      }),
    );
  });

  it('routes alert edits solely to the account alert policy API', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.accountAlertPolicyAvailable).toBe(true));
    api.updatePolicy.mockResolvedValue({
      ...DEFAULT_CLOUD_ACCOUNT_ALERT_POLICY,
      quota_alert_enabled: true,
    });
    await act(async () => {
      await result.current.saveConfig({ ...result.current.config!, quota_alert_enabled: true });
    });
    expect(api.updatePolicy).toHaveBeenCalledExactlyOnceWith({ quota_alert_enabled: true });
    expect(api.updateService).not.toHaveBeenCalled();
    expect(api.saveDesktop).not.toHaveBeenCalled();
  });

  it('does not roll back an earlier service save when a later desktop save fails', async () => {
    api.readDesktop.mockResolvedValue({
      ...DesktopPreferencesSchema.strip().parse(DEFAULT_APP_CONFIG),
      theme: 'light',
    });
    const { result, client } = mount();
    await waitFor(() => expect(result.current.serviceAvailable).toBe(true));
    await waitFor(() => expect(result.current.config?.theme).toBe('light'));
    const base = {
      ...result.current.config!,
      theme: 'light',
      language: 'en',
      proxy: {
        ...result.current.config!.proxy,
        enabled: true,
      },
    };
    api.updateService.mockImplementation(async (patch: ServiceConfigUpdate) => {
      const snapshot = {
        ...serviceConfigPlaceholder(),
        proxy: { ...serviceConfigPlaceholder().proxy, ...patch.proxy },
      };
      return { state: 'applied' as const, snapshot };
    });
    api.saveDesktop.mockRejectedValue(new Error('Desktop preferences unavailable'));

    let save!: Promise<void>;
    act(() => {
      save = result.current.saveConfig({
        ...base,
        theme: 'dark',
        proxy: { ...base.proxy, request_timeout: 211 },
      });
    });
    await act(async () => {
      await expect(save).rejects.toThrow('settings.partial-save-failed');
    });

    expect(api.updateService).toHaveBeenCalledExactlyOnceWith({
      expectedProxy: {
        enabled: serviceConfigPlaceholder().proxy.enabled,
        request_timeout: serviceConfigPlaceholder().proxy.request_timeout,
      },
      proxy: { enabled: true, request_timeout: 211 },
    });
    expect(client.getQueryData(['serviceConfig'])).toMatchObject({
      proxy: { request_timeout: 211 },
    });
    expect(api.toast).toHaveBeenLastCalledWith({
      title: 'settings.toast.saveFailed.title',
      description: 'settings.partial-save-failed',
      variant: 'destructive',
    });
    expect(result.current.saveOutcomes).toEqual([
      { owner: 'service', state: 'saved' },
      {
        owner: 'desktop',
        state: 'failed',
        error: expect.objectContaining({ message: 'Desktop preferences unavailable' }),
      },
    ]);
    expect(result.current.hasUnsavedChanges).toBe(true);
    expect(result.current.config?.theme).toBe('dark');
    api.saveDesktop.mockImplementation(async (patch) => ({
      ...DesktopPreferencesSchema.strip().parse(DEFAULT_APP_CONFIG),
      ...patch,
    }));
    await act(async () => {
      await result.current.retrySave();
    });
    expect(api.updateService).toHaveBeenCalledTimes(1);
    expect(api.saveDesktop).toHaveBeenCalledTimes(2);
    expect(result.current.hasUnsavedChanges).toBe(false);
    expect(result.current.config?.theme).toBe('dark');
    expect(result.current.saveOutcomes).toEqual([
      { owner: 'service', state: 'saved' },
      { owner: 'desktop', state: 'saved' },
    ]);
  });

  it('shows translated guidance instead of a backend error when saving fails', async () => {
    const error = new Error('Internal service RPC failed');
    api.updateService.mockRejectedValue(error);
    const { result } = mount();
    await waitFor(() => expect(result.current.serviceAvailable).toBe(true));

    let save!: Promise<void>;
    act(() => {
      save = result.current.saveConfig({
        ...result.current.config!,
        proxy: { ...result.current.config!.proxy, request_timeout: 111 },
      });
    });
    await act(async () => {
      await expect(save).rejects.toThrow('settings.partial-save-failed');
    });

    expect(api.toast).toHaveBeenLastCalledWith({
      title: 'settings.toast.saveFailed.title',
      description: 'settings.partial-save-failed',
      variant: 'destructive',
    });
    expect(result.current.saveOutcomes).toEqual([{ owner: 'service', state: 'failed', error }]);
    expect(result.current.hasUnsavedChanges).toBe(true);
  });
});
