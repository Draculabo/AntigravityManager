import { createRequire } from 'node:module';
import path from 'node:path';
import { _electron, expect, test } from '@playwright/test';
import { createRendererTestServer } from './support/renderer-test-server.mjs';

test('gateway user tokens support editing and request filtering', async ({}, testInfo) => {
  const server = await createRendererTestServer('gateway-user-tokens');
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    await server.listen();
    const url = server.resolvedUrls?.local[0];
    if (!url) {
      throw new Error('The isolated renderer server did not open.');
    }
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
    const testToken = `agm-user-${'x'.repeat(39)}m4R9`;
    env.AGM_RENDERER_PROFILE_URL = new URL(
      'renderer-updates.html?workspace&language=zh-CN&gateway-token-filters',
      url,
    ).href;
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({
      executablePath: createRequire(import.meta.url)('electron'),
      args: [
        path.join(process.cwd(), 'src/tests/performance/support/renderer-updates-main.cjs'),
        '--user-data-dir=' + testInfo.outputPath('profile'),
      ],
      env,
      timeout: 60_000,
    });
    await app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      window.setContentSize(1320, 760);
      window.show();
    });
    const page = await app.firstWindow();
    await page.getByRole('link', { name: 'API 反代', exact: true }).click({ timeout: 60_000 });
    await expect(page.getByText('手动接入', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('API 密钥', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '调用示例', exact: true })).toHaveCount(0);
    await page.getByRole('link', { name: '网关设置', exact: true }).click();
    const primaryKey = page.getByLabel('API 密钥', { exact: true });
    await expect(primaryKey).toHaveAttribute('type', 'password');
    await expect(primaryKey).toHaveValue('********');
    await page.getByText('监听与访问', { exact: false }).first().click();
    await expect(page.getByRole('switch', { name: '允许局域网访问' })).toBeVisible();
    await page.getByRole('link', { name: '用户 Token', exact: true }).click();
    const heading = page.getByRole('heading', { name: '用户 Token', exact: true });
    await expect(heading).toBeVisible();
    const exampleTrigger = page.getByRole('button', { name: '调用示例', exact: true });
    await exampleTrigger.click();
    const examples = page.getByRole('dialog', { name: '调用示例' });
    await expect(examples.locator('pre')).toContainText('Authorization: Bearer YOUR_USER_TOKEN');
    await examples.getByRole('button', { name: 'Anthropic', exact: true }).click();
    await examples.getByRole('button', { name: 'Python', exact: true }).click();
    await expect(examples.locator('pre')).toContainText('client.messages.create(');
    await expect(examples.locator('pre')).toContainText('api_key="YOUR_USER_TOKEN"');
    await examples.screenshot({
      path: testInfo.outputPath('gateway-token-call-examples.png'),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await expect(exampleTrigger).toBeFocused();
    const table = page.getByRole('table', { name: '用户 Token' });
    await expect(table.getByRole('rowheader')).toHaveCount(3);
    await expect(table.getByText('620,000', { exact: false })).toBeVisible();
    await heading.locator('../..').screenshot({
      path: testInfo.outputPath('gateway-token-list.png'),
      animations: 'disabled',
    });

    await page.getByRole('button', { name: '签发 Token', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '签发用户 Token' });
    const name = editor.getByRole('textbox', { name: '名称' });
    const models = editor.getByRole('button', { name: '允许的模型' });
    const addresses = editor.getByRole('button', { name: '允许的 IP 地址' });
    const expiration = editor.getByRole('button', { name: '有效期与备注' });
    const limits = editor.getByRole('button', { name: '用量限制' });
    const issue = editor.getByRole('button', { name: '签发 Token', exact: true });
    await expect(name).toBeFocused();
    await expect(models).toHaveAccessibleDescription('全部模型');
    await expect(models).toHaveAttribute('aria-expanded', 'false');
    await expect(expiration).toHaveAccessibleDescription('永不过期');
    const model = editor.getByRole('combobox', { name: '添加已知模型' });
    await expect(model).toBeHidden();
    await editor.screenshot({
      path: testInfo.outputPath('gateway-token-create.png'),
      animations: 'disabled',
    });
    await name.fill('Build pipeline');
    await models.click();
    await expect(
      editor.getByRole('region', { name: /允许的模型/ }).getByRole('textbox'),
    ).toHaveCount(0);
    await model.click();
    await expect(page.getByRole('option', { name: 'public-hydrogen' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'private-hydrogen' })).toHaveCount(0);
    await expect(page.getByRole('option', { name: 'claude-haiku-4-5' })).toHaveCount(0);
    await page.getByRole('option', { name: /gemini-4-hydrogen-high/ }).click();
    await expect(editor.getByRole('button', { name: '移除 gemini-4-hydrogen-high' })).toBeVisible();
    await editor.screenshot({
      path: testInfo.outputPath('gateway-token-model-access.png'),
      animations: 'disabled',
    });
    await addresses.click();
    await expect(model).toBeHidden();
    await editor.getByRole('textbox', { name: '允许的 IP 地址' }).fill('192.0.2.0/24');
    await expiration.click();
    await editor.getByText('7 天', { exact: true }).click();
    await expect(expiration).not.toHaveAccessibleDescription('永不过期');
    await editor.getByText('自定义', { exact: true }).click();
    await expect(editor.locator('input[type="datetime-local"]')).toHaveValue(/\d{4}-\d{2}-\d{2}T/);

    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(900, 460),
    );
    await limits.click();
    await expect(issue).toBeInViewport();
    await editor.getByRole('combobox', { name: 'Token 额度' }).click();
    await page.getByRole('option', { name: '每日' }).click();
    const amount = editor.getByLabel('额度数量');
    await amount.fill('0');
    await issue.click();
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(editor.getByRole('alert')).toBeVisible();
    await amount.fill('40000');
    await expect(limits).toHaveAccessibleDescription('每日 40,000 Token');
    await expect(editor.getByRole('heading', { name: '签发用户 Token' })).toBeInViewport();
    await expect(issue).toBeInViewport();
    expect(await editor.evaluate((element) => element.scrollTop)).toBe(0);
    const amountBox = await amount.boundingBox();
    const issueBox = await issue.boundingBox();
    expect(amountBox && issueBox && amountBox.y + amountBox.height <= issueBox.y).toBe(true);
    await editor.screenshot({
      path: testInfo.outputPath('gateway-token-limits.png'),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();
    await expect(page.getByRole('button', { name: '签发 Token', exact: true })).toBeFocused();

    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(900, 700),
    );
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await expect(table.getByText('Team Codex', { exact: true })).toBeVisible();
    expect(
      await page
        .getByRole('main')
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await page.getByRole('button', { name: 'Team Codex 的操作' }).click();
    await expect(page.getByRole('menuitem', { name: '轮换 Token' })).toBeVisible();
    await page.keyboard.press('Escape');
    await table
      .getByRole('row', { name: /Team Codex/ })
      .getByRole('link', { name: '查看请求' })
      .click();

    const tokenFilter = page
      .locator('details')
      .filter({ has: page.getByLabel('按名称或 Token 搜索') });
    const trigger = page.locator('summary').filter({ hasText: /^Team Codex$/ });
    await expect(trigger).toBeVisible();
    await expect(page.getByText('/v1/token-filter-fixture-0', { exact: true })).toBeVisible();
    await trigger.click();
    const search = tokenFilter.getByRole('searchbox', { name: '按名称或 Token 搜索' });
    await expect(tokenFilter.locator('input')).toHaveCount(1);
    await expect(search).toBeInViewport();
    await expect(search).toBeFocused();
    await expect(search).toHaveAttribute('placeholder', '按名称或 Token 搜索');
    await page.screenshot({
      path: testInfo.outputPath('gateway-token-traffic-filter.png'),
      animations: 'disabled',
    });
    await search.fill('qa laptop');
    await expect(tokenFilter.getByRole('button', { name: /QA laptop/ })).toBeVisible();
    await expect(tokenFilter.getByRole('button', { name: /CI smoke tests/ })).toHaveCount(0);
    await search.fill('••••n7P1');
    await tokenFilter.getByRole('button', { name: /QA laptop/ }).click();
    await expect(page.locator('summary').filter({ hasText: /^QA laptop$/ })).toBeVisible();
    await expect(page.getByText('/v1/token-filter-fixture-2', { exact: true })).toBeVisible();

    await page
      .locator('summary')
      .filter({ hasText: /^QA laptop$/ })
      .click();
    const pasteToken = (token: string) =>
      search.evaluate((input, value) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', value);
        return input.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
      }, token);
    expect(await pasteToken(`agm-user-${'z'.repeat(43)}`)).toBe(false);
    await expect(tokenFilter.getByText('没有当前用户 Token 与该值匹配。')).toBeVisible();
    await expect(search).toHaveValue('');
    expect(await pasteToken(testToken)).toBe(false);
    await expect(page.locator('summary').filter({ hasText: /^CI smoke tests$/ })).toBeVisible();
    await expect(page.getByText('/v1/token-filter-fixture-1', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '清除用户 Token 筛选' }).click();
    await expect(page.locator('summary').filter({ hasText: /^用户 Token$/ })).toBeVisible();
    await expect(page.getByText('/v1/token-filter-fixture-1', { exact: true })).toHaveCount(0);
  } finally {
    await app?.close();
    await server.close();
  }
});
