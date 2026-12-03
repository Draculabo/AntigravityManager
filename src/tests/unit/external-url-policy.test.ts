import { describe, expect, it } from 'vitest';
import { BUG_REPORT_URL } from '@/modules/app-shell/bug-report';
import { isTrustedExternalUrl } from '@/modules/app-shell/utils/externalUrlPolicy';

describe('external URL policy', () => {
  it('allows the production bug-report URL', () => {
    expect(isTrustedExternalUrl(BUG_REPORT_URL)).toBe(true);
  });

  it.each([
    'https://github.com/GMIOS25/AntigravityManager',
    'https://github.com/GMIOS25/AntigravityManager/',
    'https://github.com/GMIOS25/AntigravityManager/issues',
    'https://github.com/GMIOS25/AntigravityManager/issues/',
    'https://github.com/GMIOS25/AntigravityManager/releases/tag/v0.21.1',
    'https://github.com/GMIOS25/AntigravityManager/issues/new?template=bug_report.md',
    'https://github.com/GMIOS25/AntigravityManager/issues/new/?template=bug_report.md',
  ])('allows an owned GitHub destination: %s', (url) => {
    expect(isTrustedExternalUrl(url)).toBe(true);
  });

  it.each([
    'http://github.com/GMIOS25/AntigravityManager',
    'https://user:password@github.com/GMIOS25/AntigravityManager/issues/new?template=bug_report.md',
    'https://github.com/GMIOS25/AntigravityManager/issues/new',
    'https://github.com/GMIOS25/AntigravityManager/issues/new?template=bug_report.md#details',
    'https://github.com/GMIOS25/AntigravityManager/issues/new?template=bug_report.md&title=bug',
    'https://github.com/GMIOS25/AntigravityManager/issues/new?template=bug_report.md&template=bug_report.md',
    'https://github.com/GMIOS25/AntigravityManager/issues/new?template=feature_request.md',
    'https://github.com/GMIOS25/AntigravityManager/issues%2Fnew?template=bug_report.md',
    'https://github.com/GMIOS25/AntigravityManager/issues?template=bug_report.md',
    'https://github.com/GMIOS25/AntigravityManager/issues/322?template=bug_report.md',
    'https://github.com/GMIOS25/AntigravityManager/issues/322',
    'https://github.com/GMIOS25/AntigravityManager.evil.example/issues',
    'https://evil.example/GMIOS25/AntigravityManager',
    'not-a-url',
  ])('rejects a destination outside the narrow allowlist: %s', (url) => {
    expect(isTrustedExternalUrl(url)).toBe(false);
  });
});
