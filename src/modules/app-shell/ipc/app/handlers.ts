import { os } from '@orpc/server';
import { app } from 'electron';
import { currentEnvironment } from '../../bug-report-environment-main';
import { BugReportEnvironmentSchema } from '../../bug-report-environment';

export const currentPlatfom = os.handler(() => {
  return process.platform;
});

export const appVersion = os.handler(() => {
  return app.getVersion();
});

export const bugReportEnvironment = os
  .output(BugReportEnvironmentSchema)
  .handler(currentEnvironment);
