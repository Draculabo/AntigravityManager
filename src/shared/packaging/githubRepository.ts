export const DEFAULT_GITHUB_REPOSITORY = 'GMIOS25/AntigravityManager';

export interface GitHubRepositoryBuildEnv {
  AGM_GITHUB_REPOSITORY?: string;
  GITHUB_REPOSITORY?: string;
}

export interface GitHubRepositoryBuildConfig {
  repository: string;
  owner: string;
  name: string;
}

const GITHUB_REPOSITORY_SLUG_PATTERN =
  /^(?<owner>[A-Za-z\d](?:[A-Za-z\d-]{0,37}[A-Za-z\d])?)\/(?<name>[A-Za-z\d._-]{1,100})$/u;

export function parseGitHubRepositorySlug(value: string): GitHubRepositoryBuildConfig {
  const trimmed = value.trim();
  const match = GITHUB_REPOSITORY_SLUG_PATTERN.exec(trimmed);
  const owner = match?.groups?.owner;
  const name = match?.groups?.name;

  if (!owner || !name || owner.includes('--') || name === '.' || name === '..') {
    throw new RangeError(`Invalid GitHub repository slug: ${value}`);
  }

  return {
    repository: `${owner}/${name}`,
    owner,
    name,
  };
}

export function resolveBuildGitHubRepository(
  env: GitHubRepositoryBuildEnv = typeof process !== 'undefined'
    ? {
        AGM_GITHUB_REPOSITORY: process.env.AGM_GITHUB_REPOSITORY,
        GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
      }
    : {},
): GitHubRepositoryBuildConfig {
  const override = env.AGM_GITHUB_REPOSITORY?.trim();
  if (override) {
    return parseGitHubRepositorySlug(override);
  }

  const workflowRepository = env.GITHUB_REPOSITORY?.trim();
  if (workflowRepository) {
    return parseGitHubRepositorySlug(workflowRepository);
  }

  return parseGitHubRepositorySlug(DEFAULT_GITHUB_REPOSITORY);
}

/**
 * Resolve the repository baked into the application build.
 * Intentionally ignores runtime environment variables so shipped apps cannot have update feeds
 * redirected after installation.
 */
export function getGitHubRepositoryConfig(): GitHubRepositoryBuildConfig {
  if (typeof AGM_REPOSITORY_BUILD_CONFIG !== 'undefined') {
    return AGM_REPOSITORY_BUILD_CONFIG;
  }

  return parseGitHubRepositorySlug(DEFAULT_GITHUB_REPOSITORY);
}

export function getGitHubRepositoryUrl(
  repository = getGitHubRepositoryConfig().repository,
): string {
  return `https://github.com/${repository}`;
}

export function getGitHubRepositoryPath(
  repository = getGitHubRepositoryConfig().repository,
): string {
  return `/${repository}`;
}

export function getGitHubApiRepositoryUrl(
  repository = getGitHubRepositoryConfig().repository,
): string {
  return `https://api.github.com/repos/${repository}`;
}

export function getGitHubRawBaseUrl(
  branch: string,
  repository = getGitHubRepositoryConfig().repository,
): string {
  return `https://raw.githubusercontent.com/${repository}/${branch}`;
}

export function getJsDelivrMainUrl(
  filePath: string,
  repository = getGitHubRepositoryConfig().repository,
): string {
  const normalizedPath = filePath.replace(/^\/+/u, '');
  return `https://cdn.jsdelivr.net/gh/${repository}@main/${normalizedPath}`;
}
