import { randomUUID } from 'node:crypto';
import { appendFile, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, expect, test, type ElectronApplication } from '@playwright/test';

test('streams CLI sessions and replaces provisional usage in the selected details', async () => {
  test.setTimeout(120_000);
  const home = await mkdtemp(join(tmpdir(), 'agm-window-check-'));
  const profile = join(home, 'diagnostic');
  const root = join(home, '.gemini', 'antigravity-cli');
  async function prompt(content: string) {
    const id = randomUUID();
    const logs = join(root, 'brain', id, '.system_generated', 'logs');
    await mkdir(logs, { recursive: true });
    const file = join(logs, 'transcript.jsonl');
    const step = {
      type: 'USER_INPUT',
      content,
      step_index: 0,
      created_at: new Date().toISOString(),
    };
    await writeFile(file, JSON.stringify(step) + '\n');
    return { id, file };
  }

  let app: ElectronApplication | undefined;
  try {
    await mkdir(profile);
    await prompt('AGM window initial');
    const entry = join(home, 'launch.cjs');
    // Imports read userData before the main entry applies the diagnostic profile.
    await writeFile(
      entry,
      [
        "const { app } = require('electron');",
        "if (require('node:os').homedir() !== __dirname) throw Error('Unexpected home directory');",
        "app.setPath('userData', process.env.AGM_DIAGNOSTIC_DIRECTORY);",
        `require(${JSON.stringify(resolve('.vite/build/main.js'))});`,
      ].join('\n'),
    );
    app = await _electron.launch({
      args: [entry],
      env: {
        ...process.env,
        USERPROFILE: home,
        HOME: home,
        NODE_ENV: 'development',
        AGM_DIAGNOSTIC_DIRECTORY: profile,
        AGM_PROFILE_OWNER_ENDPOINT:
          process.platform === 'win32'
            ? `\\\\.\\pipe\\agm-check-${randomUUID()}`
            : join(home, 'owner.sock'),
      },
    });
    const page = await app.firstWindow();
    const workspace = page.locator('a[href="/workspaces"]');
    await workspace.click({ timeout: 60_000 });
    await expect(workspace).toHaveAttribute('aria-current', 'page');
    const panel = page.getByRole('region', { name: /Session details|会话详情/i });
    const rows = page.getByRole('button', { name: /AGM window/ });
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    const second = await prompt('AGM window next');
    await expect(rows).toHaveCount(2, { timeout: 15000 });
    await expect(panel).toContainText('AGM window initial');
    await page.getByRole('button', { name: /AGM window next/ }).click();
    await expect(panel).toContainText(/No reply in the local record yet|本地记录暂无回复/i);
    const response = JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      content: 'AGM window reply',
      output_tokens: 33,
    });
    await appendFile(second.file, response.slice(0, -1));
    await expect(panel).toContainText(/Some steps|部分步骤/i, { timeout: 12000 });
    await appendFile(second.file, '}\n' + response + '\n');
    await expect(panel.getByTitle('33', { exact: true })).toBeVisible({ timeout: 12000 });
    await expect(panel).toContainText(/Provisional tokens from the transcript|暂按对话记录统计/i);
    await mkdir(join(root, 'conversations'), { recursive: true });
    await copyFile(
      'src/tests/fixtures/workspace-session-activity.db',
      join(root, 'conversations', second.id + '.db'),
    );
    await expect(panel.getByTitle('2,100', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(panel.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2000');
    await expect(panel).toContainText('75%');
    await expect(panel).toContainText(/Token usage from SQLite|Token 用量来自 SQLite/i);
    await panel.screenshot({ path: test.info().outputPath('overview.png') });
    const statistics = panel.getByRole('region', { name: /Session statistics|会话统计/i });
    await statistics.screenshot({ path: test.info().outputPath('statistics.png') });
    const live = join(profile, 'session-activity', 'live');
    await mkdir(live, { recursive: true });
    async function publishActivity(state: 'running' | 'completed') {
      const observedAt = Date.now();
      await writeFile(
        join(live, `cli.${second.id}.status.json`),
        JSON.stringify({
          storage: 'cli',
          conversationId: second.id,
          channel: 'status',
          updatedAt: observedAt,
          stateObservedAt: observedAt,
          state,
          action: state === 'running' ? 'read_file' : null,
          workspacePath: null,
          accountObservations: [],
          subagents: [{ name: 'Fixture reviewer', status: state }],
        }),
      );
    }
    await publishActivity('running');
    await expect(panel).toContainText('read_file', { timeout: 15000 });
    await expect(panel).toContainText('Fixture reviewer');
    await panel.getByRole('tab', { name: /Execution log|执行记录/i }).click();
    await expect(panel.getByRole('status').filter({ hasText: 'read_file' })).toBeVisible();
    await publishActivity('completed');
    await expect(panel.getByRole('status').filter({ hasText: 'read_file' })).toHaveCount(0, {
      timeout: 15000,
    });
    await panel.getByRole('tab', { name: /^(Conversation|对话)$/i }).click();
    await expect(panel.getByText('AGM window reply', { exact: true })).toHaveCount(1);
    await panel.getByRole('tab', { name: /Execution log|执行记录/i }).click();
    await panel.getByRole('button', { name: /Model requests|模型请求/i }).click();
    const requests = panel.getByRole('table');
    await expect(requests.getByRole('cell', { name: '20 tok/s' })).toBeVisible();
    await expect(requests.getByRole('cell', { name: /^2\s*(sec|秒)$/ })).toBeVisible();
    await expect(requests.getByRole('cell', { name: /^7\s*(sec|秒)$/ })).toBeVisible();
    await requests.getByRole('button', { name: 'fixture-model' }).click();
    await expect(requests).toContainText('14.3 tok/s');
    await panel.screenshot({ path: test.info().outputPath('requests.png') });
  } finally {
    await app?.close();
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
});
