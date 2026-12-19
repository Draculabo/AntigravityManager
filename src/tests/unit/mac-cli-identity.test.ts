import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  confirmMacSharedLogin,
  classifyMacSignIn,
  parseCliLoginStatus,
} from '@/modules/antigravity-runtime/credentials/macCliIdentity';

describe('Mac sign-in feedback', () => {
  it.each([
    [1, '', 'Error: Account verification required to select a plan', 'verification-required'],
    [1, 'ACCOUNT VERIFICATION\nREQUIRED', '', 'verification-required'],
    [1, '', 'Error: login timed out', 'failed'],
    [1, '', 'Cancelled', 'failed'],
    [null, '', 'Account verification required', 'failed'],
    [0, 'Signed in', '', 'success'],
  ] as const)(
    'classifies the official response without exposing output %#',
    (code, stdout, stderr, result) => {
      expect(classifyMacSignIn(code, stdout, stderr)).toBe(result);
    },
  );
});

describe('Mac shared login', () => {
  const cli = {
    status: vi.fn<() => Promise<string | null>>(),
    signIn: vi.fn<() => Promise<boolean>>(),
  };
  beforeEach(() => {
    cli.status.mockReset().mockResolvedValue('old@example.org');
    cli.signIn.mockReset().mockResolvedValue(true);
  });
  it('only accepts a manual login after the official identity changes', async () => {
    cli.status.mockResolvedValueOnce('old@example.org').mockResolvedValueOnce('new@example.org');
    await confirmMacSharedLogin('new@example.org', true, cli);
    expect(cli.signIn).toHaveBeenCalledOnce();
    expect(cli.status).toHaveBeenCalledTimes(2);
  });
  it('leaves automatic switches noninteractive', async () => {
    await expect(confirmMacSharedLogin('new@example.org', false, cli)).rejects.toMatchObject({
      processDiagnostic: { reason: 'switched-identity-unconfirmed' },
    });
    expect(cli.signIn).not.toHaveBeenCalled();
  });
  it('does not open a browser when already signed in', async () => {
    await confirmMacSharedLogin('old@example.org', true, cli);
    expect(cli.signIn).not.toHaveBeenCalled();
  });
  it.each([true, false])(
    'rejects cancellation or the wrong identity (completed: %s)',
    async (completed) => {
      cli.signIn.mockResolvedValueOnce(completed);
      await expect(confirmMacSharedLogin('new@example.org', true, cli)).rejects.toMatchObject({
        processDiagnostic: { reason: 'switched-identity-unconfirmed' },
      });
      expect(cli.status).toHaveBeenCalledTimes(completed ? 2 : 1);
    },
  );
});
describe('official CLI login status', () => {
  it('normalizes the signed-in address without the provider label', () => {
    expect(parseCliLoginStatus('Signed in as Test@example.org (Google)\n')).toBe(
      'test@example.org',
    );
  });

  it.each([
    'Signed out',
    'Signed in as invalid',
    'Signed in as a@example.org\nSigned in as b@example.org',
  ])('does not infer an identity from ambiguous output: %s', (output) => {
    expect(parseCliLoginStatus(output)).toBeNull();
  });
});
