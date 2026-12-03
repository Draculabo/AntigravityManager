import { describe, expect, it } from 'vitest';
import { isReleaseNotesLink } from '@/modules/app-shell/update/releaseNotesLinks';
import { isTrustedExternalUrl } from '@/modules/app-shell/utils/externalUrlPolicy';

describe('release-note external navigation', () => {
  it.each([
    'https://github.com/GMIOS25/AntigravityManager/releases',
    'https://github.com/GMIOS25/AntigravityManager/pull/123',
    'https://github.com/GMIOS25/AntigravityManager/issues/123',
    'https://github.com/GMIOS25/AntigravityManager/commit/abc',
    'https://github.com/GMIOS25/AntigravityManager/compare/v1.0.0...v1.2.3',
    'https://github.com/GMIOS25/AntigravityManager/blob/main/CHANGELOG.md',
    'https://github.com/contributor-name',
  ])('allows a release-note destination: %s', (url) => {
    expect(isReleaseNotesLink(url)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'file:///C:/Windows',
    'http://github.com/GMIOS25/AntigravityManager/releases',
    'https://github.com.evil.example/GMIOS25/AntigravityManager',
    'https://github.com@evil.example/GMIOS25/AntigravityManager',
    'https://user:password@github.com/GMIOS25/AntigravityManager',
    'https://github.com/GMIOS25/AnotherRepository',
    'https://github.com/GMIOS25/AntigravityManager-other/releases',
    'https://github.com/login',
    'https://github.com/settings',
    'https://github.com/contributor-name?redirect=elsewhere',
    'https://github.com/GMIOS25/AntigravityManager/%2fother',
  ])('rejects a destination outside the release-note allowlist: %s', (url) => {
    expect(isReleaseNotesLink(url)).toBe(false);
  });

  it('keeps the broader allowance out of the existing general external-link policy', () => {
    expect(isTrustedExternalUrl('https://github.com/GMIOS25/AntigravityManager/pull/123')).toBe(
      false,
    );
    expect(isTrustedExternalUrl('https://github.com/contributor-name')).toBe(false);
  });
});
