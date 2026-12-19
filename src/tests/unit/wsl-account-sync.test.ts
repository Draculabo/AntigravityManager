import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { WslRunner } from '@/modules/antigravity-runtime/credentials/wsl-command';
import { syncRunningWslTargets } from '@/modules/antigravity-runtime/credentials/wslSync';

const account = {
  email: 'test@example.invalid',
  access_token: 'fixture-access',
  refresh_token: 'fixture-refresh',
  expiry_timestamp: 1900000000,
};
function fixture(writeResults: Record<string, 'failed' | 'recovery-failed'> = {}) {
  return vi.fn<WslRunner>(async (args, input) => {
    return {
      result: input === undefined ? 'ok' : (writeResults[args[3]] ?? 'ok'),
      output: Buffer.from('Ubuntu\r\nDebian\r\n', 'utf16le'),
    };
  });
}

function helperArgs(distribution: string, user: string, action: 'write' | 'reload') {
  return [
    '--distribution',
    distribution,
    '--user',
    user,
    '--exec',
    '/usr/bin/python3',
    '-I',
    '-c',
    readFileSync('src/modules/antigravity-runtime/credentials/wsl/credential_helper.py', 'utf8'),
    user,
    action,
    'agy',
  ];
}

describe('Windows account replication', () => {
  it('does nothing by default and rejects ambiguous or executable targets before listing', async () => {
    const run = fixture();
    expect(await syncRunningWslTargets([], 'agy', account, run)).toEqual([]);
    for (const targets of [
      ['-d:alex'],
      ['Ubuntu:../root'],
      ['Ubuntu:alex', 'ubuntu:alex'],
      ['Ubuntu:a;id'],
    ]) {
      await expect(syncRunningWslTargets(targets, 'agy', account, run)).rejects.toThrow();
    }
    expect(run).not.toHaveBeenCalled();
  });
  it('suppresses reload for every user of a partially written distribution only', async () => {
    const run = fixture({ bad: 'failed' });
    expect(
      await syncRunningWslTargets(
        ['UbUnTu:good', 'ubuntu:bad', 'Debian:dev', 'Other:user'],
        'agy',
        account,
        run,
      ),
    ).toEqual(['write-failed', 'ok', 'not-running']);
    expect(run.mock.calls).toEqual([
      [['--list', '--running', '--quiet']],
      [helperArgs('UbUnTu', 'good', 'write'), expect.any(String)],
      [helperArgs('ubuntu', 'bad', 'write'), expect.any(String)],
      [helperArgs('Debian', 'dev', 'write'), expect.any(String)],
      [helperArgs('Debian', 'dev', 'reload'), undefined],
    ]);
    for (const [args, body] of run.mock.calls) {
      expect(args.join(' ')).not.toContain(account.refresh_token);
      if (body !== undefined) {
        expect(Object.keys(JSON.parse(body))).toEqual(['token']);
      }
    }
  });
  it('reports recovery failure before write failure and skips reload for the distribution', async () => {
    const run = fixture({ bad: 'failed', recovery: 'recovery-failed' });
    expect(
      await syncRunningWslTargets(['Ubuntu:bad', 'ubuntu:recovery'], 'agy', account, run),
    ).toEqual(['recovery-failed']);
    expect(run.mock.calls).toEqual([
      [['--list', '--running', '--quiet']],
      [helperArgs('Ubuntu', 'bad', 'write'), expect.any(String)],
      [helperArgs('ubuntu', 'recovery', 'write'), expect.any(String)],
    ]);
  });
  it.each(['classic', 'ide'] as const)(
    'sends desktop and Google credentials through stdin for %s',
    async (target) => {
      const run = fixture();
      expect(await syncRunningWslTargets(['Ubuntu:alex'], target, account, run)).toEqual(['ok']);
      const body = JSON.parse(run.mock.calls[1][1] ?? '{}');
      expect(body.email).toBe(account.email);
      expect(JSON.parse(body.oauth).refresh_token).toBe(account.refresh_token);
      expect(run.mock.calls[2][1]).toBeUndefined();
    },
  );
});
