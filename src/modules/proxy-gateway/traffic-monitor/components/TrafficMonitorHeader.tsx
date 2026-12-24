import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useContext, useId, useState, type ReactNode } from 'react';
import { AlertTriangle, Database, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { ipc } from '@/ipc/manager';
import { useAuditDropReset } from '../../components/useAuditDropReset';
import { AuditStorageUsage } from '../AuditStorageUsage';
import { auditCaptureReasonKey } from '../audit-capture-reasons';
import { localTrafficSnapshot, TrafficSourceContext } from '../traffic-source';

export function TrafficMonitorHeader({ navigation }: { navigation?: ReactNode }) {
  const { t } = useTranslation();
  const source = useContext(TrafficSourceContext);
  const local = source === 'native';
  const storageId = useId();
  const [storageOpen, setStorageOpen] = useState(false);
  const resetDrops = useAuditDropReset();
  const stats = useQuery({
    queryKey: ['gateway', 'audit-stats'],
    queryFn: () => ipc.client.gateway.auditStats(),
    enabled: !local,
    refetchInterval: local ? false : 5_000,
  });
  const snapshot = useQuery({ ...localTrafficSnapshot(), enabled: false });
  return (
    <header className="relative z-10 shrink-0">
      <div className="mx-auto w-full px-4 pt-[22px] pb-0 lg:px-[26px]">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h1 className="text-page-title text-foreground truncate tracking-tight">
              {t('traffic.title')}
            </h1>
            <p className="text-muted-foreground mt-0.5 text-xs">{t('traffic.description')}</p>
          </div>
          <div className="text-muted-foreground relative flex min-w-0 flex-wrap items-center justify-end gap-2 text-xs">
            {source !== 'gateway' && snapshot.data?.incomplete && (
              <span role="status" className="text-warning">
                {t('traffic.usage-native-partial')}
              </span>
            )}
            {!local && (
              <>
                <details
                  className="group relative"
                  open={storageOpen}
                  onToggle={(event) => setStorageOpen(event.currentTarget.open)}
                >
                  <summary
                    className="bg-card border-border text-foreground hover:bg-muted/60 focus-visible:ring-ring inline-flex h-8 cursor-default list-none items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-none"
                    aria-label={stats.data ? undefined : t('traffic.storage-details')}
                    title={t('traffic.storage-details')}
                  >
                    <Database
                      className="text-muted-foreground size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    {stats.data && (
                      <span className="whitespace-nowrap tabular-nums">
                        {t('traffic.records', { count: stats.data.rows })}
                      </span>
                    )}
                  </summary>
                  <div
                    id={storageId}
                    className="bg-popover text-popover-foreground border-border absolute end-0 z-20 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border p-3 whitespace-normal shadow-md"
                  >
                    <AuditStorageUsage
                      stats={stats.data}
                      failed={stats.isError}
                      retry={() => {
                        stats.refetch();
                      }}
                    />
                    {(stats.data?.droppedCount ?? 0) > 0 && (
                      <div className="border-border mt-2 space-y-1 border-t pt-2">
                        <p className="font-medium">
                          {t('traffic.dropped', { count: stats.data?.droppedCount })}
                        </p>
                        <p className="text-muted-foreground">{t('traffic.audit-drops-scope')}</p>
                        <p className="text-muted-foreground">
                          {t('traffic.audit-last-drop-reason', {
                            reason: t(auditCaptureReasonKey(stats.data?.lastDropReason)),
                          })}
                        </p>
                      </div>
                    )}
                  </div>
                </details>
                {(stats.data?.droppedCount ?? 0) > 0 && (
                  <Badge variant="destructive" className="h-8 gap-1.5 rounded-lg px-2.5 pr-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <button
                      type="button"
                      className="focus-visible:ring-ring rounded text-start whitespace-nowrap hover:underline focus-visible:ring-2"
                      aria-expanded={storageOpen}
                      aria-controls={storageId}
                      title={t('traffic.audit-drops-scope')}
                      onClick={() => setStorageOpen((open) => !open)}
                    >
                      {t('traffic.dropped', { count: stats.data?.droppedCount })}
                    </button>
                    <button
                      type="button"
                      className="hover:bg-destructive-foreground/20 focus-visible:ring-ring rounded p-0.5 transition-colors focus-visible:ring-2 disabled:opacity-50"
                      title={t('traffic.reset-dropped')}
                      aria-label={t('traffic.reset-dropped')}
                      disabled={resetDrops.isPending}
                      aria-busy={resetDrops.isPending}
                      onClick={() => resetDrops.mutate()}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Badge>
                )}
              </>
            )}
            {!local && resetDrops.isError && (
              <p
                role="alert"
                className="text-destructive bg-popover border-border absolute end-0 top-full z-20 mt-1 rounded-md border p-2 text-xs shadow-md"
              >
                {t('traffic.reset-dropped-failed')}
              </p>
            )}
          </div>
        </div>
        {navigation && (
          <div className="border-border mt-3 flex min-w-0 items-center justify-start border-y pt-3">
            {navigation}
          </div>
        )}
      </div>
    </header>
  );
}
