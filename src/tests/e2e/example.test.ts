import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, _electron as electron } from '@playwright/test';
import { findLatestBuild, parseElectronApp } from 'electron-playwright-helpers';

test('renders the accounts page from the packaged renderer', async () => {
  const build = findLatestBuild(process.env.AGM_PACKAGE_OUTPUT);
  const { main } = parseElectronApp(build);
  const profile = await mkdtemp(join(tmpdir(), 'agm-home-check-'));
  try {
    const app = await electron.launch({
      args: ['--user-data-dir=' + profile, main],
      env: {
        ...process.env,
        NODE_ENV: 'production',
        AGM_DIAGNOSTIC_DIRECTORY: profile,
        AGM_PROFILE_OWNER_ENDPOINT:
          process.platform === 'win32'
            ? '\\\\.\\pipe\\agm-' + randomUUID()
            : join(profile, 'owner.sock'),
      },
    });
    try {
      const page = await app.firstWindow();
      await expect(page).toHaveTitle('Antigravity Manager');
      await expect(page.locator('a[href="/"]')).toHaveAttribute('aria-current', 'page');
      await expect(
        page.getByRole('main').getByRole('heading', { level: 1, name: /^(Accounts|账号列表)$/ }),
      ).toBeVisible();
    } finally {
      await app.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
