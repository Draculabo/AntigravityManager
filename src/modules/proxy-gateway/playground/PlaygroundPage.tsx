import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Columns2, Gauge, Layers, Play, Power } from 'lucide-react';
import { ipc } from '@/ipc/manager';
import { useCloudAccounts } from '@/modules/cloud-account/hooks/useCloudAccounts';
import { useAppConfig } from '@/modules/config/hooks/useAppConfig';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import {
  buildProxyModelOptions,
  isProxyExampleModelVisible,
} from '@/modules/proxy-gateway/components/proxy-example-models';
import { PlaygroundControls } from './components/PlaygroundControls';
import { PlaygroundResponseCard } from './components/PlaygroundResponseCard';
import { PlaygroundCompareView } from './components/PlaygroundCompareView';
import { PlaygroundAccountBenchmark } from './components/PlaygroundAccountBenchmark';
import { PlaygroundDualView } from './components/PlaygroundDualView';
import { runBounded } from './bounded-pool';
import {
  PLAYGROUND_COMPARE_CONCURRENCY,
  type PlaygroundExecuteInput,
  type PlaygroundExecuteResult,
  type PlaygroundReasoningEffort,
} from './playground.schema';
import {
  ProxyRiskConfirmation,
  useProxyRiskConfirmation,
} from '../components/ProxyRiskConfirmation';

export const PlaygroundPage: React.FC = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const risk = useProxyRiskConfirmation();
  const startButton = useRef<HTMLButtonElement>(null);

  const accountsQuery = useCloudAccounts();
  const { data: cloudAccounts = [] } = accountsQuery;
  const { config } = useAppConfig();

  const { data: gatewayStatus } = useQuery({
    queryKey: ['gatewayStatus'],
    queryFn: () => ipc.client.gateway.status(),
    refetchInterval: 3000,
  });

  const proxyConfig = config?.proxy;
  const availableModels = useMemo(
    () => buildProxyModelOptions(cloudAccounts, proxyConfig),
    [cloudAccounts, proxyConfig],
  );

  const [onlyVisibleModels, setOnlyVisibleModels] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('agm_playground_only_visible_models');
      return saved !== null ? saved === 'true' : true;
    } catch {
      return true;
    }
  });

  const handleToggleOnlyVisibleModels = (checked: boolean) => {
    setOnlyVisibleModels(checked);
    try {
      localStorage.setItem('agm_playground_only_visible_models', String(checked));
    } catch {
      // Ignore local storage write errors
    }
  };

  const modelVisibility = useMemo(() => config?.model_visibility ?? {}, [config?.model_visibility]);
  const visibleAvailableModels = useMemo(() => {
    if (!onlyVisibleModels) {
      return availableModels;
    }
    return availableModels.filter((model) => isProxyExampleModelVisible(model.id, modelVisibility));
  }, [availableModels, onlyVisibleModels, modelVisibility]);

  const [activeTab, setActiveTab] = useState<'single' | 'compare' | 'benchmark' | 'dual'>('single');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('auto');
  const [selectedModel, setSelectedModel] = useState<string>(
    () => visibleAvailableModels[0]?.id ?? '',
  );

  const effectiveSelectedModel = visibleAvailableModels.some((m) => m.id === selectedModel)
    ? selectedModel
    : (visibleAvailableModels[0]?.id ?? '');
  const [prompt, setPrompt] = useState<string>(() => t('playground.default-prompt'));
  const [systemPrompt, setSystemPrompt] = useState<string>('');
  const [temperature, setTemperature] = useState<number>(0.7);
  const [maxTokens, setMaxTokens] = useState<number>(2048);
  const [reasoningEffort, setReasoningEffort] = useState<PlaygroundReasoningEffort>('default');

  const [singleResult, setSingleResult] = useState<PlaygroundExecuteResult | null>(null);
  const [compareResults, setCompareResults] = useState<PlaygroundExecuteResult[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const activeRun = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      activeRun.current?.abort();
      activeRun.current = null;
    },
    [],
  );

  const baseUrl = gatewayStatus?.base_url || `http://localhost:${config?.proxy?.port || 8045}`;

  const buildInput = (accountId?: string): PlaygroundExecuteInput => ({
    accountId,
    model: effectiveSelectedModel,
    prompt,
    systemPrompt: systemPrompt.trim() || undefined,
    temperature,
    maxTokens,
    reasoningEffort: reasoningEffort === 'default' ? undefined : reasoningEffort,
  });

  const stop = () => {
    activeRun.current?.abort();
    activeRun.current = null;
    setIsRunning(false);
  };

  // Start Gateway mutation if stopped
  const startGatewayMutation = useMutation({
    mutationFn: async () => {
      const port = config?.proxy?.port || 8045;
      const result = await ipc.client.gateway.start({ port });
      if (!result.success) {
        throw new Error(
          result.reason === 'address-in-use'
            ? t('proxy.service.port_in_use_description', { port: result.port })
            : result.message,
        );
      }
      return result;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gatewayStatus'] });
      toast({ title: t('playground.gateway-started') });
    },
    onError: (err) => {
      toast({
        title: t('playground.gateway-start-failed'),
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    },
  });

  const handleRunSingle = async () => {
    if (!prompt.trim() || !effectiveSelectedModel || activeRun.current) {
      return;
    }
    const controller = new AbortController();
    activeRun.current = controller;
    setIsRunning(true);
    try {
      const res = await ipc.client.gateway.playground.execute(
        buildInput(selectedAccountId === 'auto' ? undefined : selectedAccountId),
        { signal: controller.signal },
      );
      if (activeRun.current !== controller) {
        return;
      }
      setSingleResult(res);
      if (!res.success) {
        toast({
          title: t('playground.request-failed'),
          description: res.error,
          variant: 'destructive',
        });
      }
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      toast({
        title: t('playground.request-error'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      if (activeRun.current === controller) {
        activeRun.current = null;
        setIsRunning(false);
      }
    }
  };

  const handleRunCompare = async (accountIds: string[]) => {
    if (!prompt.trim() || !effectiveSelectedModel || accountIds.length === 0 || activeRun.current) {
      return;
    }
    const controller = new AbortController();
    activeRun.current = controller;
    setIsRunning(true);
    setCompareResults([]);
    const collected = new Array<PlaygroundExecuteResult | undefined>(accountIds.length);
    try {
      await runBounded(
        accountIds,
        PLAYGROUND_COMPARE_CONCURRENCY,
        controller.signal,
        async (accountId) => {
          const result = await ipc.client.gateway.playground.execute(
            buildInput(accountId.trim() || undefined),
            { signal: controller.signal },
          );
          return result;
        },
        (index, result) => {
          collected[index] = result;
          setCompareResults(collected.filter((entry): entry is PlaygroundExecuteResult => !!entry));
        },
      );
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      toast({
        title: t('playground.compare-error'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      if (activeRun.current === controller) {
        activeRun.current = null;
        setIsRunning(false);
      }
    }
  };

  const accountNotice = cloudAccounts.length === 0 && (
    <div
      className="bg-card border-border flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm"
      role="status"
    >
      {accountsQuery.isPending ? (
        t('common.loading')
      ) : accountsQuery.isError ? (
        <>
          <span className="text-destructive">{t('cloud.error.loadFailed')}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={accountsQuery.isFetching}
            onClick={() => {
              accountsQuery.refetch();
            }}
          >
            {t('action.retry')}
          </Button>
        </>
      ) : (
        <>
          <span>{t('cloud.list.noAccounts')}</span>
          <span className="text-muted-foreground text-xs">
            {t('nav.accounts')} → {t('cloud.addAccount')}
          </span>
        </>
      )}
    </div>
  );
  const selectedAccount = cloudAccounts.find((a) => a.id === selectedAccountId);

  return (
    <div className="h-full overflow-y-auto">
      <div className="page-shell flex flex-col gap-3.5">
        <header className="border-border flex flex-col gap-3 border-b pb-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-page-title text-foreground tracking-tight">
              {t('playground.title')}
            </h1>
            <p className="text-muted-foreground mt-1 text-xs">{t('playground.description')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="bg-card border-border flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs">
              <Switch
                id="playground-filter-visible"
                checked={onlyVisibleModels}
                onCheckedChange={handleToggleOnlyVisibleModels}
              />
              <Label
                htmlFor="playground-filter-visible"
                className="flex cursor-pointer items-center gap-1.5 text-xs font-medium"
              >
                <span>{t('playground.only-visible-models')}</span>
                <Badge
                  variant="secondary"
                  className="h-4 px-1.5 text-[10px] font-medium tabular-nums"
                >
                  {visibleAvailableModels.length}/{availableModels.length}
                </Badge>
              </Label>
            </div>

            {gatewayStatus?.running ? (
              <span className="bg-success-soft text-success border-success-border inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium tabular-nums">
                <span className="bg-success h-2 w-2 rounded-full" aria-hidden="true" />
                <span>
                  {t('playground.gateway-online')} ({gatewayStatus.port})
                </span>
              </span>
            ) : (
              <span className="bg-destructive/10 text-destructive border-destructive/25 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium">
                <span className="bg-destructive h-2 w-2 rounded-full" aria-hidden="true" />
                <span>{t('playground.gateway-offline')}</span>
              </span>
            )}
          </div>
        </header>

        {gatewayStatus && !gatewayStatus.running && (
          <div className="border-warning-border bg-warning-soft text-warning flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 sm:items-center">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 sm:mt-0" aria-hidden="true" />
              <div className="text-xs leading-relaxed">
                <span className="font-semibold">{t('playground.gateway-offline-title')}</span>{' '}
                {t('playground.gateway-offline-desc')}
              </div>
            </div>
            <Button
              ref={startButton}
              size="sm"
              variant="outline"
              disabled={startGatewayMutation.isPending}
              onClick={() => {
                if (!risk.acknowledged) {
                  risk.setOpen(true);
                  return;
                }
                startGatewayMutation.mutate();
              }}
              className="border-warning-border bg-card text-warning hover:bg-card/80 h-8 shrink-0 gap-1.5 text-xs"
            >
              <Power size={13} aria-hidden="true" />
              {startGatewayMutation.isPending
                ? t('playground.starting-gateway')
                : t('playground.start-gateway')}
            </Button>
          </div>
        )}

        <ProxyRiskConfirmation
          open={risk.open}
          onOpenChange={risk.setOpen}
          pending={startGatewayMutation.isPending}
          returnFocus={() => startButton.current?.focus()}
          onConfirm={() => {
            risk.acknowledge();
            startGatewayMutation.mutate();
          }}
        />

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'single' | 'compare' | 'benchmark' | 'dual')}
          className="space-y-4"
        >
          <TabsList className="border-border flex h-auto w-full justify-start gap-1 rounded-none border-b bg-transparent p-0">
            <TabsTrigger
              value="single"
              className="text-muted-foreground data-[state=active]:border-primary data-[state=active]:text-foreground h-10 gap-1.5 rounded-none border-b-2 border-transparent bg-transparent px-3.5 text-xs font-medium shadow-none data-[state=active]:bg-transparent data-[state=active]:shadow-none"
            >
              <Play size={13} aria-hidden="true" />
              <span>{t('playground.tab-single')}</span>
            </TabsTrigger>
            <TabsTrigger
              value="compare"
              className="text-muted-foreground data-[state=active]:border-primary data-[state=active]:text-foreground h-10 gap-1.5 rounded-none border-b-2 border-transparent bg-transparent px-3.5 text-xs font-medium shadow-none data-[state=active]:bg-transparent data-[state=active]:shadow-none"
            >
              <Layers size={13} aria-hidden="true" />
              <span>{t('playground.tab-compare')}</span>
            </TabsTrigger>
            <TabsTrigger
              value="benchmark"
              className="text-muted-foreground data-[state=active]:border-primary data-[state=active]:text-foreground h-10 gap-1.5 rounded-none border-b-2 border-transparent bg-transparent px-3.5 text-xs font-medium shadow-none data-[state=active]:bg-transparent data-[state=active]:shadow-none"
            >
              <Gauge size={13} aria-hidden="true" />
              <span>{t('playground.tab-benchmark')}</span>
            </TabsTrigger>
            <TabsTrigger
              value="dual"
              className="text-muted-foreground data-[state=active]:border-primary data-[state=active]:text-foreground h-10 gap-1.5 rounded-none border-b-2 border-transparent bg-transparent px-3.5 text-xs font-medium shadow-none data-[state=active]:bg-transparent data-[state=active]:shadow-none"
            >
              <Columns2 size={13} aria-hidden="true" />
              <span>{t('playground.tab-dual')}</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="single" className="mt-0 space-y-3.5">
            <section className="bg-card border-border rounded-lg border p-5">
              <p className="text-muted-foreground mb-4 text-xs">
                {t('playground.test-single-desc')}
              </p>
              <PlaygroundControls
                accounts={cloudAccounts}
                selectedAccountId={selectedAccountId}
                onSelectAccount={setSelectedAccountId}
                selectedModel={effectiveSelectedModel}
                onSelectModel={setSelectedModel}
                prompt={prompt}
                onChangePrompt={setPrompt}
                systemPrompt={systemPrompt}
                onChangeSystemPrompt={setSystemPrompt}
                temperature={temperature}
                onChangeTemperature={setTemperature}
                maxTokens={maxTokens}
                onChangeMaxTokens={setMaxTokens}
                reasoningEffort={reasoningEffort}
                onChangeReasoningEffort={setReasoningEffort}
                isLoading={isRunning}
                onRun={handleRunSingle}
                onStop={stop}
                availableModels={visibleAvailableModels}
              />
            </section>

            {singleResult && (
              <div className="space-y-2">
                <h2 className="text-foreground text-xs font-semibold">
                  {t('playground.response')}
                </h2>
                <PlaygroundResponseCard
                  result={singleResult}
                  selectedAccountEmail={selectedAccount?.email}
                  accountAvatarUrl={selectedAccount?.avatar_url ?? undefined}
                  baseUrl={baseUrl}
                />
              </div>
            )}
          </TabsContent>

          <TabsContent value="compare" className="mt-0 space-y-3.5">
            {accountNotice}
            <section className="bg-card border-border rounded-lg border p-5">
              <p className="text-muted-foreground mb-4 text-xs">{t('playground.compare-desc')}</p>
              <PlaygroundCompareView
                accounts={cloudAccounts}
                selectedModel={effectiveSelectedModel}
                onSelectModel={setSelectedModel}
                prompt={prompt}
                onChangePrompt={setPrompt}
                isLoading={isRunning}
                onRunCompare={handleRunCompare}
                onStop={stop}
                compareResults={compareResults}
                baseUrl={baseUrl}
                availableModels={visibleAvailableModels}
              />
            </section>
          </TabsContent>

          <TabsContent value="benchmark" className="mt-0 space-y-3.5">
            {accountNotice}
            <PlaygroundAccountBenchmark
              accounts={cloudAccounts}
              availableModels={visibleAvailableModels}
              onlyVisibleModels={onlyVisibleModels}
              modelVisibility={modelVisibility}
            />
          </TabsContent>

          <TabsContent value="dual" className="mt-0 space-y-3.5">
            <PlaygroundDualView
              accounts={cloudAccounts}
              availableModels={visibleAvailableModels}
              baseUrl={baseUrl}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
};
