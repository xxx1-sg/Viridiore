/**
 * 追光分享链接：把「某座山 / 某模式 / 某一天」编码进一个可点开的 URL。
 * 好友打开后直接落到追光页的同一视图（见 pages/chase.js 对参数的解析）。
 *
 * 线上网页版地址来自 config（app.shareBase），默认 GitHub Pages 的 /app/。
 * 这样即使在桌面 / 移动 App 里分享，对方点开也能用浏览器打开。
 */
import { config } from '../config.js';

const DEFAULT_BASE = 'https://xxx1-sg.github.io/Viridiore/app/';

export function shareBase() {
  const b = String(config.get('app.shareBase', DEFAULT_BASE) || DEFAULT_BASE);
  return b.endsWith('/') ? b : `${b}/`;
}

/** 生成追光链接：#/chase?m=<山id>&k=<模式>&d=YYYYMMDD */
export function buildChaseUrl({ mountainId, mode = 'cloudsea', date } = {}) {
  const params = new URLSearchParams();
  if (mountainId) params.set('m', mountainId);
  if (mode) params.set('k', mode);
  if (date) {
    const d = String(date).slice(0, 10).replace(/-/g, '');
    if (/^\d{8}$/.test(d)) params.set('d', d);
  }
  return `${shareBase()}#/chase?${params.toString()}`;
}

/** 从当前 hash 读出链接参数 */
export function readChaseParams(hash = location.hash) {
  const q = new URLSearchParams((hash.split('?')[1] || '').split('#')[0]);
  let date = q.get('d');
  if (date && /^\d{8}$/.test(date)) {
    date = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  } else {
    date = null;
  }
  return { mountainId: q.get('m'), mode: q.get('k'), date };
}
