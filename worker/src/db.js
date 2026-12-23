/**
 * 数据层：D1 存取 + 山峰对象的规范化。
 *
 * 只依赖 D1 的 prepare/bind/all/first/run 这套接口，不假设任何框架——
 * 测试里用 node:sqlite 套一层同样的形状就能跑真 SQL，不必造假数据。
 */
import { ApiError } from './errors.js';

export const nowIso = () => new Date().toISOString();

/** 提出来的列；其余字段原样进 payload */
const COLUMN_KEYS = new Set([
  'id',
  'name',
  'area',
  'elevation',
  'lat',
  'lon',
  'difficulty',
  'published',
  'sortOrder',
  'sort_order',
  'payload',
  'updatedAt',
  'createdAt'
]);

const MAX_PAYLOAD_BYTES = 32 * 1024;

export function dbOf(env) {
  const db = env?.DB;
  if (!db) throw new ApiError('db_missing', 503, 'D1 未绑定：请在 wrangler.toml 里配 [[d1_databases]]');
  return db;
}

function intOrNull(v, min, max) {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function safeParse(text) {
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/**
 * 校验并规范化后台提交的山峰。
 *
 * 这里的严格程度是为前端服务的：`MOUNTAINS` 会被追光模型、天气查询、
 * 出行档案直接读取，字段类型一旦被后台写坏，App 会在很远的地方崩，
 * 排查成本极高。所以宁可在这里 400，也不要存进去。
 */
export function normalizeMountainInput(input = {}) {
  const raw = input && typeof input === 'object' ? input : {};

  const id = String(raw.id ?? '')
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(id)) {
    throw new ApiError('bad_id', 400, 'id 只能是小写字母、数字、短横线或下划线，最长 41 位');
  }

  const name = String(raw.name ?? '').trim();
  if (!name || name.length > 60) throw new ApiError('bad_name', 400, 'name 必填，且不超过 60 字');

  const lat = Number(raw.lat);
  const lon = Number(raw.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new ApiError('bad_lat', 400, 'lat 必须是 -90 到 90 之间的数字');
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new ApiError('bad_lon', 400, 'lon 必须是 -180 到 180 之间的数字');
  }

  const area = String(raw.area ?? '').trim().slice(0, 40) || null;
  const elevation = intOrNull(raw.elevation, 0, 9000);
  const difficulty = intOrNull(raw.difficulty, 1, 5);

  // payload 允许两种写法：直接给对象，或者把未知字段平铺在顶层
  const payload =
    raw.payload && typeof raw.payload === 'object' && !Array.isArray(raw.payload)
      ? { ...raw.payload }
      : {};
  for (const [k, v] of Object.entries(raw)) {
    if (!COLUMN_KEYS.has(k)) payload[k] = v;
  }

  const payloadJson = JSON.stringify(payload);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    throw new ApiError('payload_too_large', 413, `附加字段（route/travel 等）超过 ${MAX_PAYLOAD_BYTES} 字节`);
  }

  const sortOrder = intOrNull(raw.sortOrder ?? raw.sort_order, -9999, 9999) ?? 0;
  const published = raw.published === undefined ? true : !!raw.published;

  return { id, name, area, elevation, lat, lon, difficulty, published, sortOrder, payloadJson };
}

/** 列 → 前端认识的形状（列覆盖 payload，保证列是权威） */
export function rowToMountain(row) {
  const payload = safeParse(row.payload);
  const m = { ...payload, id: row.id, name: row.name, lat: row.lat, lon: row.lon };
  if (row.area != null) m.area = row.area;
  if (row.elevation != null) m.elevation = row.elevation;
  if (row.difficulty != null) m.difficulty = row.difficulty;
  m.published = !!row.published;
  m.sortOrder = row.sort_order ?? 0;
  m.updatedAt = row.updated_at || null;
  return m;
}

/** 公开接口不该把后台字段（published / sortOrder / updatedAt）带给 App */
export function toPublicMountain(m) {
  const out = { ...m };
  delete out.published;
  delete out.sortOrder;
  delete out.updatedAt;
  return out;
}

/** D1 的 .run() 与 node:sqlite 的返回形状不同，统一取受影响行数 */
export function changesOf(res) {
  if (!res) return 0;
  if (res.meta && typeof res.meta.changes === 'number') return res.meta.changes;
  if (typeof res.changes === 'number') return res.changes;
  return 0;
}