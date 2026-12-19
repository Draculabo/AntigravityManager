// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { denied, queryMacKeychain } from '@/shared/security/mac-keychain-query';

const execute = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: execute }));
afterEach(() => execute.mockReset());

it.each([
  [null, 'fixture\n', 'fixture'],
  [{ code: 44 }, '', null],
  [{ code: 1 }, 'ignored', denied],
  [{ killed: true }, 'partial', denied],
] as const)('classifies helper completion %j', async (error, output, expected) => {
  execute.mockImplementationOnce((_file, _args, _options, done) => done(error, output));
  expect(await queryMacKeychain('antigravity-acp')).toBe(expected);
  expect(execute).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/mac-keychain-read$/),
    ['antigravity-acp'],
    { timeout: 5000, killSignal: 'SIGKILL' },
    expect.any(Function),
  );
});

it('reports a missing helper separately from a missing credential', async () => {
  execute.mockImplementationOnce((_file, _args, _options, done) => done({ code: 'ENOENT' }, ''));
  await expect(queryMacKeychain('antigravity')).rejects.toThrow('macOS Keychain read failed');
});
