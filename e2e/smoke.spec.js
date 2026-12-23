import { test, expect } from '@playwright/test';
import { mockGeolocation, mockOpenMeteo } from './fixtures.mjs';

async function waitHomeReady(page) {
  await expect(page.locator('#miniModes .mini-mode').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#boot-splash')).toHaveCount(0);
}

test('首页模式卡跳到追光页，并在刷新后保留 query', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.goto('/#/home');
  await waitHomeReady(page);

  await page.locator('#miniModes [data-mode="sunrise"]').click();

  await expect(page).toHaveURL(/#\/chase\?mode=sunrise/);
  await expect(page.locator('#chaseModes [data-mode="sunrise"]')).toHaveClass(/is-active/);
  await expect(page.locator('#chaseProb')).toHaveText(/\d+%/);

  await page.reload();
  await expect(page.locator('#chaseModes [data-mode="sunrise"]')).toHaveClass(/is-active/);
  await expect(page.locator('#chaseProb')).toHaveText(/\d+%/);
});

test('天气取数失败时显示错误和重试按钮，不停在加载中', async ({ page }) => {
  await mockOpenMeteo(page, { fail: true });
  await page.goto('/#/weather');

  await expect(page.locator('#wxError')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#wxErrorDesc')).not.toHaveText('');
  await expect(page.locator('#wxError [data-action="retry"]')).toBeVisible();
  await expect(page.locator('#wxTemp')).toHaveText('--');
});

test('七天窗口可以选中，主卡和依据跟随切换', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.goto('/#/chase?mode=cloudsea&m=wutong');

  await expect(page.locator('#chaseDays .chase-day')).toHaveCount(7, { timeout: 20_000 });
  const selectable = page.locator('#chaseDays .chase-day:not(.is-past)');
  await expect(selectable.first()).toBeVisible();
  const target = selectable.nth(1);
  const index = await target.getAttribute('data-day-index');
  await target.click();

  await expect(page.locator(`#chaseDays .chase-day[data-day-index="${index}"]`)).toHaveClass(
    /is-selected/
  );
  await expect(page.locator('#chaseBestK')).toContainText('你选的');
});

test('新增自定义山峰后，首页选山横排立即出现', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.goto('/#/settings');

  await page.locator('[data-action="custom-add"]').click();
  const modal = page.locator('.modal');
  await modal.locator('input[name="name"]').fill('自动化测试山');
  await modal.locator('input[name="lat"]').fill('22.6000');
  await modal.locator('input[name="lon"]').fill('114.0500');
  await modal.locator('input[name="elevation"]').fill('480');
  await modal.locator('input[name="distance"]').fill('6.5');
  await modal.locator('input[name="hours"]').fill('2');
  await modal.locator('input[name="difficulty"]').fill('2');
  await modal.getByRole('button', { name: '保存' }).click();

  await expect(page.locator('.toast--ok').filter({ hasText: '已添加' })).toBeVisible();
  await page.goto('/#/home');
  await expect(
    page.locator('#mountainStrip [data-mountain-pick]').filter({ hasText: '自动化测试山' })
  ).toHaveCount(1);
});

test('用定位记录并保存轨迹，首页最近轨迹同步刷新', async ({ page }) => {
  await mockOpenMeteo(page);
  await mockGeolocation(page);
  await page.goto('/#/trail');

  await expect(page.locator('#recordBtn')).toBeVisible({ timeout: 20_000 });
  await page.locator('#recordBtn').click();
  await expect(page.locator('#recordBtn')).toContainText('结束并保存');

  await page.waitForTimeout(900);
  await page.evaluate(() => window.__setGeo(22.5811, 114.2191, 910));
  await page.waitForTimeout(900);
  await page.evaluate(() => window.__setGeo(22.5812, 114.2192, 925));

  await expect(page.locator('#trailPointCount')).toContainText(/[3-9] 个点/);
  await page.locator('#recordBtn').click();

  const modal = page.locator('.modal');
  await expect(modal.locator('input[name="name"]')).toBeVisible();
  await modal.locator('input[name="name"]').fill('自动化测试轨迹');
  await modal.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.toast--ok').filter({ hasText: '已保存到本机' })).toBeVisible();

  // 第一次保存会弹「山记得你」；有就关掉，避免挡住后续导航。
  await page.waitForTimeout(500);
  const memoryOk = page.locator('.modal').getByRole('button', { name: '好', exact: true });
  if (await memoryOk.isVisible().catch(() => false)) await memoryOk.click();

  await page.goto('/#/home');
  await expect(page.locator('#recentTrails')).toContainText('自动化测试轨迹');
});

test('云同步可以生成、轮换恢复码并注销云端账号', async ({ page }) => {
  await mockOpenMeteo(page);
  const tokenA = 'a'.repeat(64);
  const tokenB = 'b'.repeat(64);
  await page.addInitScript(() => {
    localStorage.setItem(
      'mossy.config',
      JSON.stringify({ api: { base: 'https://test.workers.dev' } })
    );
  });
  await page.route('https://test.workers.dev/api/v1/**', async (route) => {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS'
    };
    if (req.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: cors });
    }
    const path = new URL(req.url()).pathname;
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });

    if (path === '/api/v1/account' && req.method() === 'POST') {
      return json({ accountId: 'acct_test', token: tokenA });
    }
    if (path === '/api/v1/account/rotate' && req.method() === 'POST') {
      return json({ token: tokenB });
    }
    if (path === '/api/v1/account' && req.method() === 'DELETE') {
      return json({ ok: true, accountId: 'acct_test', deletedTrails: 0 });
    }
    return json({ error: 'not_found', message: 'e2e' }, 404);
  });

  await page.goto('/#/settings');
  await page.locator('details.settings-adv summary').click();
  await page.locator('[data-action="sync-account"]').click();
  await expect(page.locator('#syncRecoveryText')).toHaveText(tokenA);

  await page.locator('[data-action="sync-rotate"]').click();
  await page.locator('.modal').getByRole('button', { name: '重新生成' }).click();
  await expect(page.locator('#syncRecoveryText')).toHaveText(tokenB);

  await page.locator('[data-action="sync-delete"]').click();
  await page.locator('.modal').getByRole('button', { name: '删除云端数据' }).click();
  await expect(page.locator('#syncTitle')).toHaveText('启用云同步');
  await expect(page.locator('#syncRecovery')).toBeHidden();
});

test('设置页可以查看本机诊断，且不显示空面板', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.goto('/#/home');
  await waitHomeReady(page);
  await page.goto('/#/settings');

  await page.locator('[data-action="diagnostics"]').click();
  const report = page.locator('#diagReport');
  await expect(report).toContainText('最近 24 小时');
  await expect(report).toContainText('天气取数');
  await expect(report).toContainText('启动');
  await expect(report).toContainText('错误摘要');
});
