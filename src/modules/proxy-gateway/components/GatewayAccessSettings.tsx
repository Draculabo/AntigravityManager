import { useState } from 'react';
import {
  ServiceProxySchema,
  type ServiceConfigSnapshot,
} from '@/modules/config/service-config.schema';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CommitOnBlurNumberInput, Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SettingsDisclosureCard } from '@/modules/config/components/SettingsDisclosureCard';
import { GatewayUploadBudgetSettings } from './GatewayUploadBudgetSettings';

type ProxyConfig = ServiceConfigSnapshot['proxy'];

function getNetworkDrafts(network: ProxyConfig['network']) {
  return {
    allowlist: network.ip_allowlist.join(', '),
    blocklist: network.ip_blocklist.join(', '),
    trustedProxyCidrs: network.trusted_proxy_cidrs.join(', '),
  };
}

export function GatewayAccessSettings({
  proxyConfig,
  portEditable,
  updateProxyConfig,
}: {
  proxyConfig: ProxyConfig;
  portEditable: boolean;
  updateProxyConfig(next: ProxyConfig): Promise<void>;
}) {
  const { t } = useTranslation();
  const [invalidPort, setInvalidPort] = useState(false);
  const [invalidTimeout, setInvalidTimeout] = useState(false);
  const [networkDrafts, setNetworkDrafts] = useState(() => getNetworkDrafts(proxyConfig.network));
  const [previousNetwork, setPreviousNetwork] = useState(() =>
    getNetworkDrafts(proxyConfig.network),
  );
  const nextNetwork = getNetworkDrafts(proxyConfig.network);
  if (
    previousNetwork.allowlist !== nextNetwork.allowlist ||
    previousNetwork.blocklist !== nextNetwork.blocklist ||
    previousNetwork.trustedProxyCidrs !== nextNetwork.trustedProxyCidrs
  ) {
    setPreviousNetwork(nextNetwork);
    setNetworkDrafts((drafts) => ({
      allowlist:
        drafts.allowlist === previousNetwork.allowlist ? nextNetwork.allowlist : drafts.allowlist,
      blocklist:
        drafts.blocklist === previousNetwork.blocklist ? nextNetwork.blocklist : drafts.blocklist,
      trustedProxyCidrs:
        drafts.trustedProxyCidrs === previousNetwork.trustedProxyCidrs
          ? nextNetwork.trustedProxyCidrs
          : drafts.trustedProxyCidrs,
    }));
  }
  async function updateNetworkList(
    field: 'ip_allowlist' | 'ip_blocklist' | 'trusted_proxy_cidrs',
    draftField: 'allowlist' | 'blocklist' | 'trustedProxyCidrs',
  ) {
    if (!proxyConfig) {
      return;
    }
    const values = networkDrafts[draftField]
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const submitted = networkDrafts[draftField];
    if (values.join(', ') === proxyConfig.network[field].join(', ')) {
      setNetworkDrafts((drafts) => ({ ...drafts, [draftField]: values.join(', ') }));
      return;
    }
    await updateProxyConfig({
      ...proxyConfig,
      network: { ...proxyConfig.network, [field]: values },
    });
    setNetworkDrafts((drafts) =>
      drafts[draftField] === submitted ? { ...drafts, [draftField]: values.join(', ') } : drafts,
    );
  }

  function updateGatewayPort(value: string) {
    const port = ServiceProxySchema.shape.port.safeParse(Number(value));
    setInvalidPort(!port.success);
    if (port.success && port.data !== proxyConfig.port) {
      return updateProxyConfig({ ...proxyConfig, port: port.data });
    }
  }

  const ipFilterModeLabelKey: Record<ProxyConfig['network']['ip_filter_mode'], string> = {
    off: 'proxy.config.ip_filter_off',
    allowlist: 'proxy.config.ip_filter_allowlist',
    blocklist: 'proxy.config.ip_filter_blocklist',
    'allowlist-and-blocklist': 'proxy.config.ip_filter_both',
  };
  const ipRuleCount =
    proxyConfig.network.ip_allowlist.length +
    proxyConfig.network.ip_blocklist.length +
    proxyConfig.network.trusted_proxy_cidrs.length;
  const ipSummary =
    ipRuleCount > 0
      ? `${t(ipFilterModeLabelKey[proxyConfig.network.ip_filter_mode])} · ${ipRuleCount}`
      : t(ipFilterModeLabelKey[proxyConfig.network.ip_filter_mode]);

  return (
    <Card className="border-border gap-0 rounded-lg shadow-none">
      <CardHeader className="border-border border-b px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold">{t('proxy.workspace.listener')}</CardTitle>
          <span className="text-muted-foreground font-mono text-xs font-normal tabular-nums">
            {t(proxyConfig.network.lan_access ? 'proxy.workspace.lan' : 'proxy.workspace.local')} ·{' '}
            {proxyConfig.port}
          </span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-4 py-4 sm:px-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="gateway-port">{t('proxy.config.port')}</Label>
            <CommitOnBlurNumberInput
              id="gateway-port"
              value={proxyConfig.port}
              min={1024}
              max={65535}
              onCommit={updateGatewayPort}
              disabled={!portEditable}
              aria-invalid={invalidPort}
              aria-describedby={invalidPort ? 'gateway-port-error' : undefined}
            />
            {invalidPort && (
              <p id="gateway-port-error" role="alert" className="text-destructive text-xs">
                {t('proxy.workspace.port-invalid')}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="gateway-timeout">{t('proxy.config.timeout')}</Label>
            <CommitOnBlurNumberInput
              id="gateway-timeout"
              value={proxyConfig.generation_timeout}
              min={1}
              max={3600}
              onCommit={(value) => {
                const timeout = ServiceProxySchema.shape.generation_timeout.safeParse(
                  Number(value),
                );
                setInvalidTimeout(!timeout.success);
                if (timeout.success && timeout.data !== proxyConfig.generation_timeout) {
                  return updateProxyConfig({ ...proxyConfig, generation_timeout: timeout.data });
                }
              }}
              aria-invalid={invalidTimeout}
              aria-describedby={invalidTimeout ? 'gateway-timeout-error' : undefined}
            />
            {invalidTimeout && (
              <p id="gateway-timeout-error" role="alert" className="text-destructive text-xs">
                {t('proxy.workspace.timeout-invalid')}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="gateway-extended-first-output" className="min-w-0 wrap-anywhere">
            {t('proxy.config.extended-first-output')}
          </Label>
          <Switch
            id="gateway-extended-first-output"
            checked={proxyConfig.allow_extended_ttft_budget ?? false}
            onCheckedChange={(checked) =>
              updateProxyConfig({ ...proxyConfig, allow_extended_ttft_budget: checked })
            }
          />
        </div>
        <GatewayUploadBudgetSettings
          value={proxyConfig.min_upload_mbps}
          onChange={(min_upload_mbps) => updateProxyConfig({ ...proxyConfig, min_upload_mbps })}
        />
        <div className="border-border flex items-center justify-between gap-4 border-t pt-4">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="proxy-auto-start">{t('proxy.config.auto_start')}</Label>
            <p className="text-muted-foreground text-xs">{t('proxy.config.auto_start_desc')}</p>
          </div>
          <Switch
            id="proxy-auto-start"
            checked={proxyConfig.auto_start}
            onCheckedChange={(checked) =>
              updateProxyConfig({ ...proxyConfig, auto_start: checked })
            }
          />
        </div>
        <div className="border-border flex items-center justify-between gap-4 border-t pt-4">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="proxy-lan-access">{t('proxy.config.lan_access')}</Label>
            <p className="text-muted-foreground text-xs">{t('proxy.config.lan_access_desc')}</p>
          </div>
          <Switch
            id="proxy-lan-access"
            checked={proxyConfig.network.lan_access}
            onCheckedChange={(checked) =>
              updateProxyConfig({
                ...proxyConfig,
                network: { ...proxyConfig.network, lan_access: checked },
              })
            }
          />
        </div>
        <SettingsDisclosureCard
          title={t('proxy.config.ip_access_title', 'IP access rules')}
          description={t(
            'proxy.config.ip_access_desc',
            'Restrict model, WebSocket, and public management requests by client address. Values are comma-separated IPs or CIDR ranges.',
          )}
          summary={ipSummary}
          className="bg-background/50"
        >
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="proxy-ip-filter-mode">
                {t('proxy.config.ip_filter_mode', 'IP filter mode')}
              </Label>
              <Select
                value={proxyConfig.network.ip_filter_mode}
                onValueChange={(ip_filter_mode: ProxyConfig['network']['ip_filter_mode']) =>
                  updateProxyConfig({
                    ...proxyConfig,
                    network: { ...proxyConfig.network, ip_filter_mode },
                  })
                }
              >
                <SelectTrigger id="proxy-ip-filter-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">{t('proxy.config.ip_filter_off', 'Off')}</SelectItem>
                  <SelectItem value="allowlist">
                    {t('proxy.config.ip_filter_allowlist', 'Allowlist only')}
                  </SelectItem>
                  <SelectItem value="blocklist">
                    {t('proxy.config.ip_filter_blocklist', 'Blocklist')}
                  </SelectItem>
                  <SelectItem value="allowlist-and-blocklist">
                    {t('proxy.config.ip_filter_both', 'Allowlist and blocklist')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="proxy-ip-allowlist">
                {t('proxy.config.ip_allowlist', 'Allowed IPs or CIDRs')}
              </Label>
              <Input
                id="proxy-ip-allowlist"
                className="font-mono text-xs"
                value={networkDrafts.allowlist}
                placeholder="192.168.1.0/24, 2001:db8::/32"
                onChange={(event) =>
                  setNetworkDrafts((current) => ({ ...current, allowlist: event.target.value }))
                }
                onBlur={() => {
                  updateNetworkList('ip_allowlist', 'allowlist');
                }}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="proxy-ip-blocklist">
                {t('proxy.config.ip_blocklist', 'Blocked IPs or CIDRs')}
              </Label>
              <Input
                id="proxy-ip-blocklist"
                className="font-mono text-xs"
                value={networkDrafts.blocklist}
                placeholder="192.168.1.100, 2001:db8:bad::/48"
                onChange={(event) =>
                  setNetworkDrafts((current) => ({ ...current, blocklist: event.target.value }))
                }
                onBlur={() => {
                  updateNetworkList('ip_blocklist', 'blocklist');
                }}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="proxy-trusted-proxy-cidrs">
                {t('proxy.config.trusted_proxy_cidrs', 'Trusted proxy CIDRs')}
              </Label>
              <Input
                id="proxy-trusted-proxy-cidrs"
                className="font-mono text-xs"
                value={networkDrafts.trustedProxyCidrs}
                placeholder="10.0.0.0/8, 2001:db8:100::/48"
                onChange={(event) =>
                  setNetworkDrafts((current) => ({
                    ...current,
                    trustedProxyCidrs: event.target.value,
                  }))
                }
                onBlur={() => {
                  updateNetworkList('trusted_proxy_cidrs', 'trustedProxyCidrs');
                }}
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="proxy-allowlist-precedence">
                  {t('proxy.config.allowlist_precedence', 'Allowlist takes precedence')}
                </Label>
                <p className="text-muted-foreground text-xs">
                  {t(
                    'proxy.config.allowlist_precedence_desc',
                    'An allowlisted address can bypass a matching blocklist entry.',
                  )}
                </p>
              </div>
              <Switch
                id="proxy-allowlist-precedence"
                checked={proxyConfig.network.allowlist_takes_precedence}
                onCheckedChange={(allowlist_takes_precedence) =>
                  updateProxyConfig({
                    ...proxyConfig,
                    network: { ...proxyConfig.network, allowlist_takes_precedence },
                  })
                }
              />
            </div>
          </div>
        </SettingsDisclosureCard>
      </CardContent>
    </Card>
  );
}
