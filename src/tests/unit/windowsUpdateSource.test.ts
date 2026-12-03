import { describe, expect, it } from 'vitest';
import {
  getWindowsNsisUpdateBaseUrl,
  getWindowsUpdateBaseUrl,
} from '@/modules/app-shell/update/windowsUpdateSource';

describe('Windows update source', () => {
  it('uses per-arch static storage paths for Squirrel and NSIS feeds', () => {
    expect(getWindowsUpdateBaseUrl({ platform: 'win32', arch: 'x64' })).toBe(
      'https://raw.githubusercontent.com/GMIOS25/AntigravityManager/release-updates/win32/x64',
    );
    expect(getWindowsUpdateBaseUrl({ platform: 'win32', arch: 'arm64' })).toBe(
      'https://raw.githubusercontent.com/GMIOS25/AntigravityManager/release-updates/win32/arm64',
    );
    expect(getWindowsNsisUpdateBaseUrl('x64')).toBe(
      'https://raw.githubusercontent.com/GMIOS25/AntigravityManager/release-updates/nsis/win32/x64',
    );
  });

  it('supports an explicit repository override', () => {
    expect(
      getWindowsUpdateBaseUrl({
        platform: 'win32',
        arch: 'x64',
        repository: 'ExampleOrg/ForkManager',
      }),
    ).toBe('https://raw.githubusercontent.com/ExampleOrg/ForkManager/release-updates/win32/x64');
    expect(getWindowsNsisUpdateBaseUrl('arm64', 'ExampleOrg/ForkManager')).toBe(
      'https://raw.githubusercontent.com/ExampleOrg/ForkManager/release-updates/nsis/win32/arm64',
    );
  });
});
