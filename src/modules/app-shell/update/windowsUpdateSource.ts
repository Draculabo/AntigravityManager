import { getGitHubRawBaseUrl } from '@/shared/packaging/githubRepository';

export function getWindowsUpdateBaseUrl({
  platform = process.platform,
  arch = process.arch,
  repository,
}: {
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  repository?: string;
} = {}) {
  return `${getGitHubRawBaseUrl('release-updates', repository)}/${platform}/${arch}`;
}

export function getWindowsNsisUpdateBaseUrl(
  arch: NodeJS.Architecture = process.arch,
  repository?: string,
): string {
  return `${getGitHubRawBaseUrl('release-updates', repository)}/nsis/win32/${arch}`;
}
