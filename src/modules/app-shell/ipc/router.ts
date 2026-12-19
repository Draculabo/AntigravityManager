import { app } from './app';
import { diagnosisRouter } from '../diagnosis/router';
import { systemHandler } from './system/handler';
import { theme } from './theme';
import { window } from './window';

export const appShellRouter = {
  diagnosis: diagnosisRouter,
  app,
  system: systemHandler,
  theme,
  window,
};
