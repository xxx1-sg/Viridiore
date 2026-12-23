/** 应用入口 */
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/pages.css';

import { themeManager } from './core/theme.js';
import { mountShell, maybeShowIntro } from './components/shell.js';
import { registerPage, setContainer, start } from './router.js';
import { ensureWeather } from './state.js';
import { toastError } from './core/toast.js';
import { escapeHtml } from './core/dom.js';
import { initUpdater } from './services/updater.js';
import { hydrateMountains } from './services/backend.js';
import { processDue as processReminders } from './services/reminder.js';
import { recordDiagnostic } from './services/diagnostics.js';

import home from './pages/home.js';
import mountains from './pages/mountains.js';
import mountain from './pages/mountain.js';
import weather from './pages/weather.js';
import chase from './pages/chase.js';
import trail from './pages/trail.js';
import hike from './pages/hike.js';
import offline from './pages/offline.js';
import settings from './pages/settings.js';

/**
 * 五个主入口（首页 / 山峰 / 追光 / 轨迹 / 天气）+ 设置，
 * 外加两个上下文页：单山详情（mountain）、上山中（hike）。
 * 已下架的模块（SOS / 队友 / 气压 / 装备 / 路书 / AI 对话）代码已删除，
 * 不再保留空壳目录，需要时从 git 历史里取回再评估。
 */
[home, mountains, mountain, chase, trail, hike, weather, offline, settings].forEach(registerPage);

/**
 * 启动闪屏最短展示时长：动画（光环/加载条/文字浮现）需要一点时间才看得见，
 * 否则启动太快会「闪一下就没了」，反而像卡顿。留足约 0.9s 让动效完整呈现。
 */
const BOOT_MIN_MS = 900;
const bootStartedAt = performance.now();

function hideSplash() {
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  const remain = Math.max(0, BOOT_MIN_MS - (performance.now() - bootStartedAt));
  setTimeout(() => {
    splash.classList.add('is-hidden');
    setTimeout(() => splash.remove(), 600);
  }, remain);
}

function registerServiceWorker() {
  const isHttp =
    location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1';
  if (!isHttp || !('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[sw] 注册失败', err);
      recordDiagnostic('sw', { ok: false, detail: err?.message || '注册失败' });
    });
  });
}

function captureInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__installPrompt = e;
  });
}

async function boot() {
  themeManager.init();
  captureInstallPrompt();

  const root = document.getElementById('app');
  const shell = mountShell(root);
  setContainer(shell.pageRoot);

  // 自建后台（可选）：先用上次缓存把山峰表换掉（同步、瞬时），再后台刷新。
  // 没配 VITE_API_BASE 时这里是空操作，行为与没有后台时完全一致。
  hydrateMountains();

  // 首屏数据（不阻塞渲染）
  ensureWeather().catch((err) => console.warn('[boot] 天气预取失败', err));

  await start(shell.pageRoot, 'home');
  recordDiagnostic('boot', { ok: true, ms: performance.now() - bootStartedAt, detail: '首屏完成' });
  hideSplash();
  // 首次进入：等启动闪屏收起后再弹轻量引导，避免被闪屏盖住
  setTimeout(() => {
    maybeShowIntro().catch((err) => console.warn('[boot] 引导未显示', err));
  }, 1600);
  registerServiceWorker();
  initUpdater();
  processReminders();
  if (window.Capacitor?.isNativePlatform?.()) {
    import('./services/liveupdate.js').then((m) => m.initLiveUpdate()).catch(() => {});
  }

  // 全局错误提示（诊断只记摘要，不记堆栈和用户数据）
  window.addEventListener('unhandledrejection', (e) => {
    console.warn('[unhandledrejection]', e.reason);
    recordDiagnostic('error', {
      ok: false,
      detail: `unhandledrejection: ${e.reason?.message || e.reason || 'unknown'}`
    });
  });
}

window.addEventListener('error', (e) => {
  // 资源加载失败（图片 / 瓦片）也会冒泡到 window，但没有 message；不要把它记成脚本错误。
  const message = e.message || e.error?.message;
  if (!message) return;
  console.error('[global error]', e.error || e.message);
  recordDiagnostic('error', { ok: false, detail: `error: ${message}` });
});

boot().catch((err) => {
  console.error('[boot] 启动失败', err);
  recordDiagnostic('error', { ok: false, detail: `boot: ${err?.message || err}` });
  const splash = document.getElementById('boot-splash');
  if (splash)
    splash.innerHTML = `<div style="color:#fff;text-align:center;padding:24px">
    <div style="font-size:18px;margin-bottom:8px">应用启动失败</div>
    <div style="font-size:12px;opacity:.75;max-width:320px">${escapeHtml(err.message || '')}</div>
  </div>`;
  toastError('应用启动失败，请刷新重试');
});
