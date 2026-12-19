import { app } from 'electron';
import { release, version } from 'node:os';
import type { BugReportEnvironment } from './bug-report-environment';

export function currentEnvironment(): BugReportEnvironment {
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    osVersion: `${version()} (${release()})`,
    architecture: process.arch,
    electronVersion: process.versions.electron ?? 'Unavailable',
    nodeVersion: process.versions.node,
  };
}
