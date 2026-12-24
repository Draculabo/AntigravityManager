const pendingValidationAccounts = new Map<string, number>();
const PENDING_VALIDATION_TTL_MS = 30 * 60 * 1000;

export function markAccountValidationOpened(accountId: string): void {
  pendingValidationAccounts.set(accountId, Date.now());
}

export function clearAccountValidationOpened(accountId: string): void {
  pendingValidationAccounts.delete(accountId);
}

export function takePendingAccountValidationAccounts(now = Date.now()): string[] {
  const accountIds: string[] = [];
  for (const [accountId, openedAt] of pendingValidationAccounts) {
    pendingValidationAccounts.delete(accountId);
    if (now - openedAt <= PENDING_VALIDATION_TTL_MS) {
      accountIds.push(accountId);
    }
  }
  return accountIds;
}
