import { ipc } from '@/ipc/manager';
import type { AgentTool } from '../agent-tools/agent-tools.schema';
import type { ClientConfigPlan } from '../agent-tools/client-config.schema';
import type { ConnectionProfileView } from '../connection-profiles/connection-profiles.schema';
import { openClawConfigVersion } from '../agent-tools/openclaw-config-version';

type Tool = ConnectionProfileView['client'];
const quickDshProfiles = ['web', 'desktop'] as const;
type QuickDshProfile = (typeof quickDshProfiles)[number];

export interface NativeToolStatus {
  connected: boolean;
  available: boolean;
  replacement?: boolean;
  hasBackup?: boolean;
  canRevoke?: boolean;
  configPath?: string;
  configPaths?: string[];
  baseUrl?: string | null;
  model?: string | null;
  installedVersion?: string | null;
  dshProfiles?: { available: QuickDshProfile[]; connected: QuickDshProfile[] };
}

export interface NativeToolConnection {
  status(baseUrl: string): Promise<NativeToolStatus>;
  connect(
    baseUrl: string,
    model: string,
    models: readonly string[],
    status?: NativeToolStatus,
    options?: { syncOpenCodeAccounts: boolean },
  ): Promise<unknown>;
  disconnect(baseUrl: string, status?: NativeToolStatus): Promise<unknown>;
  restore?(): Promise<unknown>;
  revoke?(): Promise<unknown>;
}

function agentTool(tool: AgentTool): NativeToolConnection {
  return {
    async status(baseUrl) {
      const status = await ipc.client.gateway.agentTools.status({ tool, baseUrl });
      return {
        connected: status.isConfigured,
        available: true,
        replacement: !status.isConfigured && Boolean(status.currentBaseUrl),
        hasBackup: status.hasBackup,
        configPath: status.configPath,
        baseUrl: status.currentBaseUrl,
        model: status.model,
      };
    },
    connect: (baseUrl, model) => ipc.client.gateway.agentTools.configure({ tool, baseUrl, model }),
    disconnect: () => ipc.client.gateway.agentTools.remove({ tool }),
    restore: () => ipc.client.gateway.agentTools.restore({ tool }),
  };
}

async function applyClientConfig(plan: ClientConfigPlan) {
  const preview = await ipc.client.gateway.clientConfig.preview(plan);
  await ipc.client.gateway.clientConfig.mutate({ plan, expectedSourceHash: preview.sourceHash });
}

function clientConfig(client: 'hermes' | 'openclaw'): NativeToolConnection {
  return {
    async status() {
      const status = await ipc.client.gateway.clientConfig.status({ client });
      const removal = status.exists
        ? await ipc.client.gateway.clientConfig.preview({ client, action: 'remove' })
        : undefined;
      return {
        available: true,
        connected: removal?.changed === true,
        configPath: status.configPath,
        installedVersion: status.version,
      };
    },
    connect(baseUrl, activateModel, models, status) {
      const common = {
        action: 'sync' as const,
        baseUrl,
        activateModel,
        models: models.slice(0, 256),
      };
      return applyClientConfig(
        client === 'hermes'
          ? { ...common, client, discoverModels: true }
          : {
              ...common,
              client,
              version: openClawConfigVersion(status?.installedVersion),
              modelsMode: 'merge',
            },
      );
    },
    disconnect: () => applyClientConfig({ client, action: 'remove' }),
  };
}

async function readDshStatus(): Promise<NativeToolStatus> {
  const profiles = await Promise.all(
    quickDshProfiles.map(async (profile) => {
      const status = await ipc.client.gateway.dsh.status({ profile });
      const preview = status.exists
        ? await ipc.client.gateway.dsh.preview({ profile, action: 'remove' })
        : undefined;
      return { profile, status, baseUrl: preview?.baseUrl };
    }),
  );
  const available = profiles.filter(({ status }) => status.exists);
  const connected = available.filter(({ baseUrl }) => Boolean(baseUrl));
  const current = connected[0] ?? available[0];
  return {
    available: available.length > 0,
    connected: connected.length > 0,
    configPath: current?.status.patchPath,
    configPaths: available.map(({ status }) => status.patchPath),
    baseUrl: current?.baseUrl,
    dshProfiles: {
      available: available.map(({ profile }) => profile),
      connected: connected.map(({ profile }) => profile),
    },
  };
}

async function removeDshProfile(profile: QuickDshProfile) {
  const preview = await ipc.client.gateway.dsh.preview({ profile, action: 'remove' });
  await ipc.client.gateway.dsh.remove({ profile, expectedSourceHash: preview.sourceHash });
}

export const nativeToolConnections: Partial<Record<Tool, NativeToolConnection>> = {
  claude: agentTool('claude'),
  codex: agentTool('codex'),
  opencode: {
    async status(baseUrl) {
      const status = await ipc.client.gateway.openCodeStatus({ baseUrl });
      return {
        connected: status.isConfigured,
        available: true,
        hasBackup: status.hasBackup,
        canRevoke: status.keyConfigured,
        configPath: status.configPath,
        baseUrl: status.currentBaseUrl,
      };
    },
    connect: (baseUrl, _model, models, _status, options) =>
      ipc.client.gateway.syncOpenCode({
        baseUrl,
        models: models.slice(0, 256).map((id) => ({ id })),
        syncAccounts: options?.syncOpenCodeAccounts ?? false,
      }),
    disconnect: (baseUrl) => ipc.client.gateway.clearOpenCode({ baseUrl, clearLegacy: false }),
    restore: () => ipc.client.gateway.restoreOpenCode(),
    revoke: () => ipc.client.gateway.revokeOpenCodeKey(),
  },
  hermes: clientConfig('hermes'),
  openclaw: clientConfig('openclaw'),
  dsh: {
    status: readDshStatus,
    async connect(baseUrl, activateModel, models, status) {
      const profiles = (status ?? (await readDshStatus())).dshProfiles;
      const applied: QuickDshProfile[] = [];
      try {
        for (const profile of profiles?.available ?? []) {
          if (profiles?.connected.includes(profile)) {
            continue;
          }
          const plan = {
            action: 'sync' as const,
            profile,
            protocol: 'openai-completions' as const,
            baseUrl,
            activateModel,
            models: models.slice(0, 256),
            credentialRef: 'ANTIGRAVITY_MANAGER',
            credentialMode: 'manager-key' as const,
          };
          const preview = await ipc.client.gateway.dsh.preview(plan);
          await ipc.client.gateway.dsh.sync({ ...plan, expectedSourceHash: preview.sourceHash });
          applied.push(profile);
        }
      } catch (cause) {
        const failures: unknown[] = [cause];
        for (const profile of applied.reverse()) {
          try {
            await removeDshProfile(profile);
          } catch (error) {
            failures.push(error);
          }
        }
        if (failures.length > 1) {
          throw new AggregateError(failures, 'DSH connection recovery failed');
        }
        throw cause;
      }
    },
    async disconnect(_baseUrl, status) {
      for (const profile of (status ?? (await readDshStatus())).dshProfiles?.connected ?? []) {
        await removeDshProfile(profile);
      }
    },
  },
};
