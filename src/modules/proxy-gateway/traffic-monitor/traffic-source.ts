import { createContext, useContext } from 'react';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { ipc } from '@/ipc/manager';
import type { TrafficAuditListInput } from '../audit/traffic-audit.types';
import type { UsageOverviewInput } from '../audit/usage-overview.schema';
import type { UsageActivityInput } from '../audit/usage-trends.schema';
import {
  AUDIT_SESSION_OPTIONS_LIMIT,
  type AuditSessionOptionsInput,
} from '../audit/audit-session-options.schema';
import {
  combinedTrafficActivity,
  combinedTrafficList,
  combinedUsageOverview,
  type TrafficUsageResult,
} from './combined-traffic-data';
import {
  localTrafficActivity,
  localTrafficDetail,
  localTrafficFilterOptions,
  localTrafficList,
  localTrafficSessions,
  localUsageOverview,
  type LocalClient,
  type TrafficRequestRow,
} from './native-traffic-data';

export type TrafficOrigin = 'gateway' | 'native';
export const TrafficSourceContext = createContext<TrafficOrigin | 'combined'>('gateway');

export const localTrafficSnapshot = () =>
  queryOptions({
    queryKey: ['native-traffic', 'snapshot'],
    queryFn: () => ipc.client.workspace.sessionActivity.nativeTraffic(),
    staleTime: 30_000,
  });

export function useTrafficSource() {
  const source = useContext(TrafficSourceContext);
  const local = source === 'native';
  const combined = source === 'combined';
  const queryClient = useQueryClient();
  const snapshot = () => queryClient.fetchQuery(localTrafficSnapshot());
  return {
    local,
    combined,
    source,
    overview: async (input: UsageOverviewInput): Promise<TrafficUsageResult> => {
      if (combined) {
        return combinedUsageOverview(await snapshot(), input, (query) =>
          ipc.client.gateway.auditUsageOverview(query),
        );
      }
      return local
        ? localUsageOverview(await snapshot(), input)
        : ipc.client.gateway.auditUsageOverview(input);
    },
    list: async (
      input: TrafficAuditListInput,
      client?: LocalClient,
    ): Promise<{ items: TrafficRequestRow[]; total: number }> =>
      combined
        ? combinedTrafficList(
            await snapshot(),
            input,
            (query) => ipc.client.gateway.auditList(query),
            client,
          )
        : local
          ? localTrafficList(await snapshot(), input, client)
          : ipc.client.gateway.auditList(input),
    requestReader: async (client?: LocalClient) => {
      if (local) {
        const records = await snapshot();
        return (input: TrafficAuditListInput) =>
          Promise.resolve(localTrafficList(records, input, client));
      }
      if (combined) {
        const records = await snapshot();
        return (input: TrafficAuditListInput) =>
          combinedTrafficList(
            records,
            input,
            (query) => ipc.client.gateway.auditList(query),
            client,
          );
      }
      return (input: TrafficAuditListInput) => ipc.client.gateway.auditList(input);
    },
    filterOptions: async () => {
      if (combined) {
        const [records, gateway] = await Promise.all([
          snapshot(),
          ipc.client.gateway.auditFilterOptions(),
        ]);
        const { modelFamilies } = localTrafficFilterOptions(records);
        return {
          ...gateway,
          modelFamilies: [...new Set([...gateway.modelFamilies, ...modelFamilies])].sort(),
        };
      }
      return local
        ? localTrafficFilterOptions(await snapshot())
        : ipc.client.gateway.auditFilterOptions();
    },
    detail: async (id: string) =>
      local ? localTrafficDetail(await snapshot(), id) : ipc.client.gateway.auditDetail({ id }),
    sessions: async (input: AuditSessionOptionsInput, signal: AbortSignal) => {
      if (combined) {
        const [records, gateway] = await Promise.all([
          snapshot(),
          ipc.client.gateway.auditSessionOptions(input, { signal }),
        ]);
        const native = localTrafficSessions(records, input);
        const rows = [...gateway.rows, ...native.rows].sort(
          (a, b) => b.lastSeen - a.lastSeen || a.sessionId.localeCompare(b.sessionId),
        );
        const unique = new Map<string, (typeof rows)[number]>();
        for (const row of rows) {
          const existing = unique.get(row.sessionId);
          if (!existing) {
            unique.set(row.sessionId, row);
          } else if (!existing.title && row.title) {
            unique.set(row.sessionId, { ...existing, title: row.title });
          }
        }
        const page = [...unique.values()].slice(0, AUDIT_SESSION_OPTIONS_LIMIT);
        const last = page.at(-1);
        return {
          rows: page,
          ...(input.kind === 'search' &&
            last &&
            (gateway.next || native.next || unique.size > page.length) && {
              next: {
                sessionId: last.sessionId,
                lastSeen: last.lastSeen,
                through:
                  input.cursor?.through ?? Math.max(gateway.next?.through ?? 0, records.asOf),
              },
            }),
        };
      }
      return local
        ? localTrafficSessions(await snapshot(), input)
        : ipc.client.gateway.auditSessionOptions(input, { signal });
    },
    activity: async (
      input: UsageActivityInput,
      client: LocalClient | undefined,
      signal: AbortSignal,
    ) => {
      if (combined) {
        const [records, gateway] = await Promise.all([
          snapshot(),
          client ? [] : ipc.client.gateway.auditUsageActivity(input, { signal }),
        ]);
        return combinedTrafficActivity(
          gateway,
          localTrafficActivity(records, { ...input.filters, localClient: client }),
        );
      }
      return local
        ? localTrafficActivity(await snapshot(), { ...input.filters, localClient: client })
        : ipc.client.gateway.auditUsageActivity(input, { signal });
    },
    invalidateLocal: () =>
      queryClient.invalidateQueries({
        queryKey: ['native-traffic', 'snapshot'],
        refetchType: 'none',
      }),
  };
}
