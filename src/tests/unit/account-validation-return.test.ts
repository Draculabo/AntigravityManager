import { describe, expect, it } from 'vitest';
import {
  clearAccountValidationOpened,
  markAccountValidationOpened,
  takePendingAccountValidationAccounts,
} from '@/modules/cloud-account/services/account-validation-return.service';

describe('account validation return tracking', () => {
  it('consumes a recently opened validation account once', () => {
    const accountId = `validation-${Date.now()}`;
    const openedAt = Date.now();
    markAccountValidationOpened(accountId);

    expect(takePendingAccountValidationAccounts(openedAt)).toEqual([accountId]);
    expect(takePendingAccountValidationAccounts(openedAt)).toEqual([]);
  });

  it('drops expired entries and supports clearing a pending account', () => {
    const expiredAccountId = `expired-${Date.now()}`;
    const clearedAccountId = `cleared-${Date.now()}`;
    markAccountValidationOpened(expiredAccountId);
    markAccountValidationOpened(clearedAccountId);
    clearAccountValidationOpened(clearedAccountId);

    expect(takePendingAccountValidationAccounts(Date.now() + 30 * 60 * 1000 + 1)).toEqual([]);
  });
});
