// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_APP_CONFIG } from '@/modules/config/types';
import { ServiceProxySchema } from '@/modules/config/service-config.schema';
import { GatewayAccessSettings } from '@/modules/proxy-gateway/components/GatewayAccessSettings';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

it('preserves edited network fields when a health refresh replaces the config', async () => {
  const { api_key: _apiKey, upstream_proxy, ...proxy } = DEFAULT_APP_CONFIG.proxy;
  const config = {
    ...ServiceProxySchema.parse({ ...proxy, upstream_proxy: { enabled: upstream_proxy.enabled } }),
    api_key_configured: false,
    upstream_proxy_configured: false,
  };
  const update = vi.fn().mockResolvedValue(undefined);
  const { rerender } = render(
    <GatewayAccessSettings proxyConfig={config} portEditable updateProxyConfig={update} />,
  );
  const allowlist = document.querySelector<HTMLInputElement>('#proxy-ip-allowlist')!;
  const blocklist = document.querySelector<HTMLInputElement>('#proxy-ip-blocklist')!;
  fireEvent.change(allowlist, { target: { value: '192.168.1.0/24,10.0.0.0/8' } });
  const refreshed = {
    ...config,
    network: { ...config.network, ip_blocklist: ['192.168.2.0/24'] },
  };
  rerender(
    <GatewayAccessSettings proxyConfig={refreshed} portEditable updateProxyConfig={update} />,
  );
  expect(allowlist.value).toBe('192.168.1.0/24,10.0.0.0/8');
  expect(blocklist.value).toBe('192.168.2.0/24');
  fireEvent.blur(allowlist);
  await waitFor(() =>
    expect(update).toHaveBeenCalledExactlyOnceWith({
      ...refreshed,
      network: { ...refreshed.network, ip_allowlist: ['192.168.1.0/24', '10.0.0.0/8'] },
    }),
  );
});
