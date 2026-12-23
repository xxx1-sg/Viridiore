import { defineConfig } from '@playwright/test';

/**
 * 端到端冒烟配置。
 *
 * - 默认使用 Playwright 自带 Chromium（CI 里 npx playwright install chromium）。
 * - 本机可设 PLAYWRIGHT_CHANNEL=msedge 使用已安装的 Edge，免下载浏览器。
 * - webServer 只负责启动 vite preview；先运行 npm run build。
 */
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    channel
  },
  webServer: {
    command: 'npm run preview -- --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000
  }
});
