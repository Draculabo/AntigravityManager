import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GITHUB_REPOSITORY,
  getGitHubApiRepositoryUrl,
  getGitHubRawBaseUrl,
  getGitHubRepositoryConfig,
  getGitHubRepositoryPath,
  getGitHubRepositoryUrl,
  getJsDelivrMainUrl,
  parseGitHubRepositorySlug,
  resolveBuildGitHubRepository,
} from '@/shared/packaging/githubRepository';

describe('GitHub repository configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('defaults to the fork repository when no build override is provided', () => {
    expect(DEFAULT_GITHUB_REPOSITORY).toBe('GMIOS25/AntigravityManager');
    expect(resolveBuildGitHubRepository({})).toEqual({
      repository: 'GMIOS25/AntigravityManager',
      owner: 'GMIOS25',
      name: 'AntigravityManager',
    });
  });

  it('prefers AGM_GITHUB_REPOSITORY over GITHUB_REPOSITORY during build resolution', () => {
    expect(
      resolveBuildGitHubRepository({
        AGM_GITHUB_REPOSITORY: 'CustomOwner/CustomRepo',
        GITHUB_REPOSITORY: 'GMIOS25/AntigravityManager',
      }),
    ).toEqual({
      repository: 'CustomOwner/CustomRepo',
      owner: 'CustomOwner',
      name: 'CustomRepo',
    });

    expect(
      resolveBuildGitHubRepository({
        AGM_GITHUB_REPOSITORY: '   ',
        GITHUB_REPOSITORY: 'AnotherUser/ForkedManager',
      }),
    ).toEqual({
      repository: 'AnotherUser/ForkedManager',
      owner: 'AnotherUser',
      name: 'ForkedManager',
    });
  });

  it('rejects invalid repository slugs and URLs', () => {
    for (const invalid of [
      '',
      'owner-only',
      'https://github.com/GMIOS25/AntigravityManager',
      'GMIOS25/AntigravityManager/extra',
      '-badowner/repo',
      'bad--owner/repo',
      'owner/.',
      'owner/..',
      'owner/repo?query=1',
    ]) {
      expect(() => parseGitHubRepositorySlug(invalid)).toThrow(RangeError);
    }
  });

  it('ignores runtime GITHUB_REPOSITORY env vars when reading baked runtime config', () => {
    vi.stubEnv('GITHUB_REPOSITORY', 'EvilOwner/EvilRepo');
    vi.stubEnv('AGM_GITHUB_REPOSITORY', 'EvilOwner/EvilRepo');

    expect(getGitHubRepositoryConfig()).toEqual({
      repository: 'GMIOS25/AntigravityManager',
      owner: 'GMIOS25',
      name: 'AntigravityManager',
    });
  });

  it('uses baked AGM_REPOSITORY_BUILD_CONFIG when defined and constructs repository URLs', () => {
    vi.stubGlobal('AGM_REPOSITORY_BUILD_CONFIG', {
      repository: 'AuthorOrg/ManagerFork',
      owner: 'AuthorOrg',
      name: 'ManagerFork',
    });

    expect(getGitHubRepositoryConfig()).toEqual({
      repository: 'AuthorOrg/ManagerFork',
      owner: 'AuthorOrg',
      name: 'ManagerFork',
    });
    expect(getGitHubRepositoryUrl()).toBe('https://github.com/AuthorOrg/ManagerFork');
    expect(getGitHubRepositoryPath()).toBe('/AuthorOrg/ManagerFork');
    expect(getGitHubApiRepositoryUrl()).toBe('https://api.github.com/repos/AuthorOrg/ManagerFork');
    expect(getGitHubRawBaseUrl('release-updates')).toBe(
      'https://raw.githubusercontent.com/AuthorOrg/ManagerFork/release-updates',
    );
    expect(getJsDelivrMainUrl('/package.json')).toBe(
      'https://cdn.jsdelivr.net/gh/AuthorOrg/ManagerFork@main/package.json',
    );
  });
});
