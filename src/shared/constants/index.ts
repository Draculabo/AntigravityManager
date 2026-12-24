export const LOCAL_STORAGE_KEYS = {
  LANGUAGE: 'lang',
  THEME: 'theme',
};

export const IPC_CHANNELS = {
  START_ORPC_SERVER: 'start-orpc-server',
  DESKTOP_ZOOM_COMMAND: 'desktop-zoom-command',
  CHECK_FOR_UPDATES: 'check-for-updates',
  DOWNLOAD_UPDATE: 'download-update',
  INSTALL_UPDATE: 'install-update',
  DISMISS_MANUAL_UPDATE: 'dismiss-manual-update',
  MANUAL_UPDATE_AVAILABLE: 'manual-update-available',
  MANUAL_UPDATE_RENDERER_READY: 'manual-update-renderer-ready',
  GET_OBSERVABILITY_CONFIG: 'get-observability-config',
  OPEN_EXTERNAL_URL: 'open-external-url',
  START_PERFORMANCE_RECORDING: 'start-performance-recording',
  STOP_PERFORMANCE_RECORDING: 'stop-performance-recording',
  TRAFFIC_AUDIT_EVENT: 'traffic-audit-event',
  ACCOUNT_VALIDATION_RECHECK: 'account-validation-recheck',
  SAVE_TRAFFIC_AUDIT_BODY: 'save-traffic-audit-body',
  SAVE_TRAFFIC_AUDIT_SESSION: 'save-traffic-audit-session',
  SAVE_TRAFFIC_AUDIT_HAR: 'save-traffic-audit-har',
};
