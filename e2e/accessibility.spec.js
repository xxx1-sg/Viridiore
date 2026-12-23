import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
import { mockOpenMeteo } from './fixtures.mjs';

test('首页没有 serious / critical 可访问性问题', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.goto('/#/home');
  await expect(page.locator('#miniModes .mini-mode').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#boot-splash')).toHaveCount(0);

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical'
  );
  expect(
    blocking.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' '))
    }))
  ).toEqual([]);
});
