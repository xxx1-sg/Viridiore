/** 基于 hash 的路由（Electron file:// 与 Capacitor 下同样可靠） */
import { prefsStore, bus } from './core/store.js';
import { escapeHtml } from './core/dom.js';

const routes = new Map();
let container = null;
let currentId = null;
let currentCleanup = null;
let booting = null;

export function registerPage(page) {
  routes.set(page.id, page);
}

export function getPages() {
  return [...routes.values()];
}

export function currentPageId() {
  return currentId;
}

function parseHash() {
  const raw = (location.hash || '').replace(/^#\/?/, '');
  const [id, ...rest] = raw.split('?');
  return { id: id || 'home', query: rest.join('?') };
}

export function setContainer(el) {
  container = el;
}

function buildPage(page) {
  const section = document.createElement('section');
  section.className = 'page';
  section.id = `page-${page.id}`;
  section.setAttribute('aria-label', page.title || page.id);
  section.innerHTML = page.template ? page.template() : '';
  container.appendChild(section);
  page.el = section;
  page.mounted = false;
  return section;
}

function hashFor(id, query) {
  return `#/${id}${query ? `?${query}` : ''}`;
}

async function activate(id, { replace = false, query = '' } = {}) {
  const page = routes.get(id) || routes.get('home');
  if (!page) return;

  if (id === currentId && page.mounted) {
    // 同一页面再次进入：只有带了新的参数（如 #/chase?mode=stars）才通知页面刷新，
    // 否则保持原状，避免点「当前页」时白重绘一次。
    if (!query) return;
    try {
      await page.onShow?.(page.el, { query });
    } catch (err) {
      console.error('[router] 页面参数处理失败', id, err);
    }
    if (location.hash !== hashFor(page.id, query)) {
      history.replaceState(null, '', hashFor(page.id, query));
    }
    return;
  }

  currentCleanup?.();
  currentCleanup = null;

  [...container.children].forEach((child) => child.classList.remove('is-active'));

  const section = page.el || buildPage(page);
  section.classList.add('is-active');

  document.title = `${page.title} · 晓山青`;

  if (!page.mounted) {
    try {
      currentCleanup = (await page.mount?.(section, { query })) || null;
    } catch (err) {
      console.error('[router] 页面挂载失败', id, err);
      section.innerHTML = `<div class="empty"><div class="empty__title">页面加载失败</div><div class="empty__desc">${escapeHtml(err.message || '')}</div></div>`;
    }
    page.mounted = true;
  } else {
    try {
      await page.onShow?.(section, { query });
    } catch (err) {
      console.error('[router] 页面唤醒失败', id, err);
    }
  }

  currentId = page.id;
  prefsStore.set({ lastPage: page.id });
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  bus.emit('route:change', page.id);

  // 保留 query：分享链接 / 模式深链在刷新后仍然指向同一视图
  if (!replace && location.hash !== hashFor(page.id, query)) {
    history.replaceState(null, '', hashFor(page.id, query));
  }
}

/**
 * 跳转。支持带参数：navigate('chase?mode=stars')
 * @param {string} path 形如 'home' / 'chase?mode=stars&m=qiniang'
 * @param {{replace?: boolean}} [options]
 */
export function navigate(path, options = {}) {
  const raw = String(path || '').replace(/^#\/?/, '');
  const [id, ...rest] = raw.split('?');
  const query = rest.join('?');
  const page = routes.get(id);
  if (!page) {
    console.warn('[router] 未知路由', id);
    return;
  }
  const target = hashFor(id, query);
  if (location.hash === target) {
    activate(id, { ...options, query });
  } else {
    location.hash = target;
  }
}

export function start(containerEl, defaultId = 'home') {
  container = containerEl;
  window.addEventListener('hashchange', () => {
    const { id, query } = parseHash();
    activate(id, { query });
  });
  const { id, query } = parseHash();
  booting = activate(routes.has(id) ? id : defaultId, { query });
  return booting;
}

export function refresh() {
  if (!currentId) return;
  const { query } = parseHash();
  activate(currentId, { query });
}
