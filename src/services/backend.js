/**
 * 自建后台客户端：远端山峰表 + 匿名反馈上报。
 *
 * 三条原则：
 *
 * 1. **没配就整体关闭。** `api.base` 为空时所有函数直接返回，
 *    行为和没有后台时完全一致——没部署的人也拿到了同一份代码。
 *
 * 2. **本地仍是主库。** 远端只覆盖「内置山峰表」，而且要整批通过结构校验才采用；
 *    拿到不合规的数据就整批丢掉，绝不半信半疑地用。山区没信号时照常读内置数据。
 *
 * 3. **反馈不自动上传。** 原来的设计是「只导出不上传」，加后台不能把这条
 *    悄悄改成后台上传。上传只发生在用户按按钮的时候。
 */
import { config } from '../config.js';
import { MOUNTAINS } from '../data/mountains.js';

const CACHE_KEY = 'mossy.mountains.remote';
const CACHE_TTL = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT = 5000;
const MAX_UPLOAD = 300;

let onChange = null;

/** 山峰表被替换后回调（main.js 用它广播给界面） */
export function onMountainsChange(fn) {
  onChange = fn;
}

export function apiBase() {
  const raw = String(config.get('api.base') || '').trim();
  if (!raw) return '';
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return withProto.replace(/\/+$/, '');
}

export function hasBackend() {
  return !!apiBase();
}

/**
 * 远端数据的结构校验。
 * 这些字段会被追光模型、天气查询、出行档案直接读，坏一条就可能让页面崩在
 * 很远的地方，所以宁可整批不用。
 */
export function isValidMountainList(list) {
  if (!Array.isArray(list) || list.length === 0) return false;
  const ids = new Set();
  return list.every((m) => {
    if (!m || typeof m !== 'object') return false;
    if (typeof m.id !== 'string' || !m.id) return false;
    if (typeof m.name !== 'string' || !m.name) return false;
    if (ids.has(m.id)) return false;
    ids.add(m.id);
    const lat = Number(m.lat);
    const lon = Number(m.lon);
    return (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lon) <= 180
    );
  });
}

/**
 * 用远端数据替换内置山峰表。
 *
 * 为什么是 `splice` 而不是重新赋值：`MOUNTAINS` 被十几个模块按引用 import，
 * 重新赋值只会改到本模块的绑定，别的模块还指着旧数组。原地替换才行。
 */
export function applyMountains(list) {
  if (!isValidMountainList(list)) return false;
  MOUNTAINS.splice(0, MOUNTAINS.length, ...list);
  if (onChange) {
    try {
      onChange(MOUNTAINS);
    } catch {
      /* 界面回调出错不该影响数据替换 */
    }
  }
  return true;
}

function readCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (!raw || !Array.isArray(raw.list)) return null;
    if (Date.now() - Number(raw.at || 0) > CACHE_TTL) return null;
    return raw.list;
  } catch {
    return null;
  }
}

function writeCache(list) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), list }));
  } catch {
    /* 配额满了就下次再说，不影响本次使用 */
  }
}

/** 拉一次远端山峰表；不抛异常，失败就返回原因 */
export async function refreshMountains({ timeout = FETCH_TIMEOUT } = {}) {
  const base = apiBase();
  if (!base) return { ok: false, reason: 'no-backend' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`${base}/api/v1/mountains`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!isValidMountainList(data?.mountains)) throw new Error('远端山峰数据格式不对，已忽略');

    writeCache(data.mountains);
    applyMountains(data.mountains);
    return { ok: true, count: data.mountains.length };
  } catch (err) {
    return { ok: false, reason: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 启动时调用：先用上次的缓存（同步、瞬时）把表格换掉，再不阻塞地刷新。
 * 这样首帧就能看到上次的远端数据，而不用等网络。
 */
export function hydrateMountains() {
  if (!hasBackend()) return;
  const cached = readCache();
  if (cached) applyMountains(cached);
  refreshMountains().catch(() => {});
}

/**
 * 上传匿名反馈样本。
 * 服务端会再走一遍白名单，所以这里直接传整行也不会泄漏多余字段。
 */
export async function sendFeedback(samples) {
  const base = apiBase();
  if (!base) return { ok: false, reason: 'no-backend' };

  const list = (Array.isArray(samples) ? samples : [samples]).slice(0, MAX_UPLOAD);
  let accepted = 0;
  let duplicate = 0;
  let failed = 0;

  for (const sample of list) {
    try {
      const res = await fetch(`${base}/api/v1/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(sample)
      });
      if (!res.ok) {
        failed += 1;
        continue;
      }
      const data = await res.json().catch(() => ({}));
      if (data?.duplicate) duplicate += 1;
      else accepted += 1;
    } catch {
      failed += 1;
    }
  }

  return { ok: failed === 0, accepted, duplicate, failed, total: list.length };
}