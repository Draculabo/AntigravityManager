export function isPrivateAccountIpc(path: string): boolean {
  return (
    path === 'cloud/submitAuthCode' ||
    path.startsWith('cloud/oauthSession/') ||
    path === 'cloud/credentialImport/importToken' ||
    path === 'cloud/listCloudAccounts' ||
    path === 'cloud/updateOrganization'
  );
}

const sessionActivityPolling = new Set([
  'workspace/sessionActivity/list',
  'workspace/sessionActivity/listPage',
  'workspace/sessionActivity/detail',
  'workspace/sessionActivity/agentContext',
  'workspace/sessionActivity/timeline',
  'workspace/sessionActivity/nativeTraffic',
]);

export function isAuditManagementIpc(path: string): boolean {
  return (
    path === 'proc/getOperation' ||
    path === 'proc/isProcessRunning' ||
    path === 'gateway/status' ||
    path === 'gateway/modelAvailability' ||
    sessionActivityPolling.has(path) ||
    isPrivateAccountIpc(path) ||
    path.startsWith('gateway/audit') ||
    path.startsWith('gateway/thought') ||
    path.startsWith('gateway/userTokens/') ||
    path.startsWith('config/') ||
    path.startsWith('app/diagnosticLogs/') ||
    (path.startsWith('gateway/') && path.toLowerCase().includes('opencode'))
  );
}

export function readIpcSessionId(input: unknown): string | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  for (const key of ['session_id', 'sessionId', 'conversation_id', 'conversationId']) {
    const value = Reflect.get(input, key);
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
}
