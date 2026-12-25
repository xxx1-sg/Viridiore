/**
 * 半公开实况打卡 · 客户端。
 *
 * 和「匿名反馈样本」不同，实况会出现在别人能看到的看板上，所以这里的
 * 白名单更严：只保留「山 / 光类型 / 看到或白跑 / 日期 / 粗时段 / 是否带照片(0/1)」，
 * **绝不**把坐标、精确时间、昵称、照片、一句话原文送出去。
 *
 * 三条原则：
 *   1. 默认关闭：只有用户在某次打卡里勾了「公开这次实况」才调用 publish。
 *   2. 没后台即整体关闭：`hasBackend()` 为假时所有函数直接返回，行为和没这功能一样。
 *   3. 可撤回：发布时生成本地 editToken，用户可凭它删掉自己那条。
 */
import { apiBase, hasBackend } from './backend.js';

export const SIGHTING_MODES = ['cloudsea', 'sunrise', 'stars'];
export const SIGHTING_SLOTS = ['dawn', 'day', 'dusk', 'night'];

const MINE_KEY = 'mossy.sightings.mine';
const FETCH_TIMEOUT = 6000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 时间戳 → 粗时段（本地时区）。只到「黎明/白天/黄昏/夜」这一层。 */
export function slotOfDay(ts = Date.now()) {
  const h = new Date(ts).getHours();
  if (h >= 5 && h < 8) return 'dawn';
  if (h >= 8 && h < 16) return 'day';
  if (h >= 16 && h < 19) return 'dusk';
  return 'night';
}

/**
 * 白名单：把一条打卡记录压成可公开的实况。非法则返回 null。
 * 这一步就是隐私边界——输入可以很丰富，输出只有 6 个字段。
 */
export function toPublicSighting(row = {}) {
  const mode = SIGHTING_MODES.includes(row.mode) ? row.mode : null;
  if (!mode) return null;
  const mountainId = String(row.mountainId ?? '').trim();
  if (!mountainId || mountainId.length > 64) return null;
  const date = String(row.date ?? '').trim();
  if (!DATE_RE.test(date)) return null;

  const outcome =
    row.outcome === 1 || row.outcome === true || row.observed === 1 || row.observed === true ? 1 : 0;
  const slot = SIGHTING_SLOTS.includes(row.slot) ? row.slot : slotOfDay(row.ts || Date.now());
  const hasPhoto = row.hasPhoto || row.photoId || row.photoDataUrl ? 1 : 0;

  return { mountainId, mode, outcome, date, slot, hasPhoto };
}

function randomId() {
  try {
    return crypto.randomUUID().replace(/-/g, '');
  } catch {
    return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
}

function randomToken() {
  const arr = new Uint8Array(16);
  try {
    crypto.getRandomValues(arr);
  } catch {
    for (let i = 0; i < arr.length; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readMine() {
  try {
    const v = JSON.parse(localStorage.getItem(MINE_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeMine(patch) {
  try {
    localStorage.setItem(MINE_KEY, JSON.stringify(patch));
  } catch {
    /* 配额满了就算了，最多丢撤回凭据 */
  }
}

/**
 * 发布一条实况。**必须由用户显式勾选后调用**，不做任何自动上传。
 * @returns {{ok:boolean, id?:string, reason?:string}}
 */
export async function publishSighting(row = {}) {
  if (!hasBackend()) return { ok: false, reason: 'no-backend' };
  const pub = toPublicSighting(row);
  if (!pub) return { ok: false, reason: 'invalid' };

  const id = randomId();
  const editToken = randomToken();
  const base = apiBase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(`${base}/api/v1/sightings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...pub, id, editToken }),
      signal: controller.signal
    });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const mine = readMine();
    mine[id] = { editToken, mountainId: pub.mountainId, at: Date.now() };
    writeMine(mine);
    return { ok: true, id };
  } catch (err) {
    return { ok: false, reason: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** 撤回自己发布的一条实况（凭本地保存的 editToken） */
export async function revokeSighting(id) {
  if (!hasBackend()) return { ok: false, reason: 'no-backend' };
  const mine = readMine();
  const rec = mine[id];
  if (!rec?.editToken) return { ok: false, reason: 'not-mine' };
  const base = apiBase();
  try {
    const res = await fetch(`${base}/api/v1/sightings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'X-Sighting-Token': rec.editToken, Accept: 'application/json' }
    });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    delete mine[id];
    writeMine(mine);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err?.message || String(err) };
  }
}

/** 拉某山近期实况聚合；不抛异常，失败返回原因 */
export async function fetchSightings(mountainId, { hours = 72 } = {}) {
  if (!hasBackend()) return { ok: false, reason: 'no-backend' };
  const base = apiBase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(
      `${base}/api/v1/sightings?mountainId=${encodeURIComponent(mountainId)}&hours=${hours}`,
      { headers: { Accept: 'application/json' }, signal: controller.signal }
    );
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, reason: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** 本地记录过的实况 id（用于撤回入口） */
export function mySightingIds() {
  return Object.keys(readMine());
}
