import { ipcRenderer, contextBridge, webFrame, type IpcRendererEvent } from 'electron';
import {
  isDesktopZoom,
  isDesktopZoomCommand,
  type DesktopZoomCommand,
} from './modules/app-shell/desktop-appearance';
import type { RendererPerformanceSnapshot } from './modules/app-shell/performance-recorder/types';
import {
  TrafficAuditEventSchema,
  type TrafficAuditEvent,
} from './modules/proxy-gateway/audit/traffic-audit.types';
import { IPC_CHANNELS } from './shared/constants';
import type { AccountValidationRecheckEvent } from './types';

window.addEventListener('message', (event) => {
  if (event.data === IPC_CHANNELS.START_ORPC_SERVER) {
    const [serverPort] = event.ports;

    ipcRenderer.postMessage(IPC_CHANNELS.START_ORPC_SERVER, null, [serverPort]);
  }
});

const electronBridge = {
  getObservabilityConfig: () => {
    return ipcRenderer.invoke(IPC_CHANNELS.GET_OBSERVABILITY_CONFIG);
  },
  setDesktopZoom: (level: unknown) => {
    if (!isDesktopZoom(level)) {
      throw new RangeError('Unsupported desktop zoom level.');
    }
    webFrame.setZoomFactor(level / 100);
  },
  onDesktopZoomCommand: (callback: (command: DesktopZoomCommand) => void) => {
    const handler = (_event: IpcRendererEvent, command: unknown) => {
      if (isDesktopZoomCommand(command)) {
        callback(command);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.DESKTOP_ZOOM_COMMAND, handler);
    return () => ipcRenderer.off(IPC_CHANNELS.DESKTOP_ZOOM_COMMAND, handler);
  },
  onManualUpdateAvailable: (callback: (update: ManualUpdateInfo) => void) => {
    const handler = (_event: IpcRendererEvent, update: ManualUpdateInfo) => callback(update);
    ipcRenderer.on(IPC_CHANNELS.MANUAL_UPDATE_AVAILABLE, handler);
    ipcRenderer.send(IPC_CHANNELS.MANUAL_UPDATE_RENDERER_READY);
    return () => ipcRenderer.off(IPC_CHANNELS.MANUAL_UPDATE_AVAILABLE, handler);
  },
  onTrafficAuditEvent: (callback: (event: TrafficAuditEvent) => void) => {
    const handler = (_event: IpcRendererEvent, payload: unknown) => {
      // Zod can initialize before the page applies its CSP; event parsing must never compile code.
      const parsed = TrafficAuditEventSchema.safeParse(payload, { jitless: true });
      if (parsed.success) {
        callback(parsed.data);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.TRAFFIC_AUDIT_EVENT, handler);
    return () => ipcRenderer.off(IPC_CHANNELS.TRAFFIC_AUDIT_EVENT, handler);
  },
  onAccountValidationRecheck: (callback: (event: AccountValidationRecheckEvent) => void) => {
    const handler = (_event: IpcRendererEvent, payload: unknown) => {
      if (!payload || typeof payload !== 'object') {
        return;
      }
      const candidate = payload as Record<string, unknown>;
      if (
        typeof candidate.accountId === 'string' &&
        (candidate.status === 'checking' ||
          candidate.status === 'success' ||
          candidate.status === 'failure')
      ) {
        callback({ accountId: candidate.accountId, status: candidate.status });
      }
    };
    ipcRenderer.on(IPC_CHANNELS.ACCOUNT_VALIDATION_RECHECK, handler);
    return () => ipcRenderer.off(IPC_CHANNELS.ACCOUNT_VALIDATION_RECHECK, handler);
  },
  checkForUpdates: () => {
    return ipcRenderer.invoke(IPC_CHANNELS.CHECK_FOR_UPDATES);
  },
  downloadUpdate: () => {
    return ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_UPDATE);
  },
  installUpdate: () => {
    return ipcRenderer.invoke(IPC_CHANNELS.INSTALL_UPDATE);
  },
  dismissManualUpdate: (version: string) => {
    return ipcRenderer.invoke(IPC_CHANNELS.DISMISS_MANUAL_UPDATE, version);
  },
  openExternalUrl: (url: string) => {
    return ipcRenderer.invoke(IPC_CHANNELS.OPEN_EXTERNAL_URL, url);
  },
  saveTrafficAuditBody: (bodyId: string, suggestedName: string) => {
    return ipcRenderer.invoke(IPC_CHANNELS.SAVE_TRAFFIC_AUDIT_BODY, bodyId, suggestedName);
  },
  saveTrafficAuditHar: (requestId: string, suggestedName: string) => {
    return ipcRenderer.invoke(IPC_CHANNELS.SAVE_TRAFFIC_AUDIT_HAR, requestId, suggestedName);
  },
  saveTrafficAuditSession: (sessionId: string, suggestedName: string) => {
    return ipcRenderer.invoke(IPC_CHANNELS.SAVE_TRAFFIC_AUDIT_SESSION, sessionId, suggestedName);
  },
  ...(import.meta.env.ANTIGRAVITY_ENABLE_PERFORMANCE_RECORDER === '1'
    ? {
        startPerformanceRecording: (label: string) => {
          return ipcRenderer.invoke(IPC_CHANNELS.START_PERFORMANCE_RECORDING, label);
        },
        stopPerformanceRecording: (snapshot: RendererPerformanceSnapshot) => {
          return ipcRenderer.invoke(IPC_CHANNELS.STOP_PERFORMANCE_RECORDING, snapshot);
        },
      }
    : {}),
};

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('electron', electronBridge);
} else {
  window.electron = electronBridge;
}
