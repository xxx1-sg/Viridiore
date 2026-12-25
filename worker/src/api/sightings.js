/**
 * 半公开实况打卡（sightings）。
 *
 * 定位：把「今天有人在梧桐山看到云海」这类实时信号做成共享看板，
 * 但把每条公开记录压到「山 x 光类型 x 看到/白跑 x 日期 x 粗时段」这一层，
 * 坐标、精确时间、昵称、账号、照片、一句话原文统统不进这张表。
 *
 * 三条不可退让的边界：
 *   1. 白名单入库：只读那 6 个公开字段，多余字段直接丢弃。
 *   2. 聚合展示 + k-匿名：对外只给聚合计数；某山某模式样本 < minK 一律 withheld。
 *   3. 到期即删：实况是实时信号，超过保留期（默认 72h）由写入时顺带清掉。
 */
import { ApiError } from '../errors.js';
import { changesOf } from '../db.js';

export const SIGHTING_MODES = ['cloudsea', 'sunrise', 'stars'];
export const SIGHTING_SLOTS = ['dawn', 'day', 'dusk', 'night'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MIN_TOKEN_LEN = 8;
const MAX_TOKEN_LEN = 128;

const DEFAULT_TTL_HOURS = 72;
const DEFAULT_MIN_K = 3;
const MAX_HOURS = 24 * 14;

/* ---------------- 尽力而为的入站限流（isolate 内存） ---------------- */

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;
const MAX_TRACKED = 5000;
const buckets = new Map();

export function allowSighting(ip = '', now = Date.now()) {
  if (!ip) return true;
  const b = buckets.get(ip);
  if (!b || now >= b.resetAt) {
    if (buckets.size >= MAX_TRACKED) {
      for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
      if (buckets.size >= MAX_TRACKED) buckets.clear();
    }
    buckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (b.count >= MAX_PER_WINDOW) return false;
  b.count += 1;
  return true;
}

/** 仅测试用 */
export function resetSightingRateLimit() {
  buckets.clear();
}

/* ---------------- 工具 ---------------- */

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function envInt(env, key, fallback, min, max) {
  const n = Math.round(Number(env?.[key]));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * 白名单提取一条公开实况（不含 id / 令牌）。供 API 与单测复用。
 * 非法字段抛 ApiError(400)，确保脏数据不会进库。
 */
export function normalizeSighting(raw = {}) {
  const mode = String(raw.mode ?? '').trim();
  if (!SIGHTING_MODES.includes(mode)) {
    throw new ApiError('invalid_sighting', 400, `mode 只能是 ${SIGHTING_MODES.join(' / ')}`);
  }

  const slot = String(raw.slot ?? '').trim();
  if (!SIGHTING_SLOTS.includes(slot)) {
    throw new ApiError('invalid_sighting', 400, `slot 只能是 ${SIGHTING_SLOTS.join(' / ')}`);
  }

  const date = String(raw.date ?? '').trim();
  if (!DATE_RE.test(date)) {
    throw new ApiError('invalid_sighting', 400, 'date 必须是 YYYY-MM-DD');
  }

  const outcomeRaw = raw.outcome ?? raw.observed;
  if (outcomeRaw !== 0 && outcomeRaw !== 1 && outcomeRaw !== true && outcomeRaw !== false) {
    throw new ApiError('invalid_sighting', 400, 'outcome 只能是 0 或 1');
  }
  const outcome = outcomeRaw === 1 || outcomeRaw === true ? 1 : 0;

  const hasPhoto = raw.hasPhoto || raw.has_photo ? 1 : 0;

  const mountainId = String(raw.mountainId ?? '').trim();
  if (!mountainId || mountainId.length > 64) {
    throw new ApiError('invalid_sighting', 400, 'mountainId 必填且不超过 64 字');
  }

  return { mountainId, mode, outcome, date, slot, hasPhoto };
}

/* ---------------- 写入 ---------------- */

export async function addSighting(db, raw = {}, env = {}) {
  const clean = normalizeSighting(raw);

  const id = String(raw.id ?? '').trim();
  if (!ID_RE.test(id)) {
    throw new ApiError('invalid_sighting', 400, 'id 必须是 8-64 位的字母 / 数字 / _ / -');
  }
  const editToken = String(raw.editToken ?? raw.edit_token ?? '').trim();
  if (editToken.length < MIN_TOKEN_LEN || editToken.length > MAX_TOKEN_LEN) {
    throw new ApiError('invalid_sighting', 400, `editToken 必填，长度 ${MIN_TOKEN_LEN}-${MAX_TOKEN_LEN}`);
  }

  const ttlHours = envInt(env, 'SIGHTINGS_TTL_HOURS', DEFAULT_TTL_HOURS, 1, 24 * 30);
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000).toISOString();
  const editHash = await sha256Hex(editToken);

  try {
    await db.prepare('DELETE FROM sightings WHERE expires_at < ?').bind(createdAt).run();
  } catch {
    /* 清理失败不影响本次写入 */
  }

  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO sightings
         (id, mountain_id, mode, outcome, date, slot, has_photo, edit_hash, created_at, expires_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind(
      id,
      clean.mountainId,
      clean.mode,
      clean.outcome,
      clean.date,
      clean.slot,
      clean.hasPhoto,
      editHash,
      createdAt,
      expiresAt
    )
    .run();

  const accepted = changesOf(res) > 0;
  return { accepted, duplicate: !accepted, id };
}

/* ---------------- 聚合看板 ---------------- */

export async function listSightings(db, { mountainId, hours, env = {} } = {}) {
  const mid = String(mountainId ?? '').trim();
  if (!mid || mid.length > 64) {
    throw new ApiError('invalid_sighting', 400, 'mountainId 必填');
  }
  const h = envInt({ hours }, 'hours', 72, 1, MAX_HOURS);
  const minK = envInt(env, 'SIGHTINGS_MIN_K', DEFAULT_MIN_K, 1, 100);

  const now = new Date();
  const cutoff = new Date(now.getTime() - h * 3600 * 1000).toISOString();
  const nowIso = now.toISOString();

  const { results } = await db
    .prepare(
      `SELECT mode, outcome, has_photo, slot
       FROM sightings
       WHERE mountain_id = ? AND created_at >= ? AND expires_at > ?
       ORDER BY created_at DESC`
    )
    .bind(mid, cutoff, nowIso)
    .all();

  const rows = results || [];
  const total = rows.length;
  const suppressed = total < minK;

  const byModeMap = new Map();
  for (const r of rows) {
    if (!byModeMap.has(r.mode)) byModeMap.set(r.mode, { mode: r.mode, n: 0, saw: 0, dud: 0, hasPhoto: 0 });
    const cell = byModeMap.get(r.mode);
    cell.n += 1;
    if (r.outcome) cell.saw += 1;
    else cell.dud += 1;
    if (r.has_photo) cell.hasPhoto += 1;
  }

  const byMode = [...byModeMap.values()]
    .sort((a, b) => b.n - a.n)
    .map((c) =>
      c.n < minK
        ? { mode: c.mode, withheld: true }
        : { mode: c.mode, withheld: false, n: c.n, saw: c.saw, dud: c.dud, hasPhoto: c.hasPhoto }
    );

  const latestSlot = rows.length ? rows[0].slot : null;

  return {
    mountainId: mid,
    hours: h,
    minK,
    suppressed,
    total: suppressed ? null : total,
    latestSlot: suppressed ? null : latestSlot,
    byMode: suppressed ? [] : byMode
  };
}

/* ---------------- 撤回 ---------------- */

export async function revokeSighting(db, id, token) {
  const sid = String(id ?? '').trim();
  if (!ID_RE.test(sid)) throw new ApiError('invalid_sighting', 400, 'id 不合法');
  if (!token) throw new ApiError('unauthorized', 401, '缺少撤销令牌');

  const row = await db.prepare('SELECT edit_hash FROM sightings WHERE id = ?').bind(sid).first();
  if (!row) throw new ApiError('not_found', 404, '没有这条实况（可能已过期）');

  const hash = await sha256Hex(token);
  if (hash !== row.edit_hash) throw new ApiError('forbidden', 403, '撤销令牌不对');

  await db.prepare('DELETE FROM sightings WHERE id = ?').bind(sid).run();
  return { removed: true, id: sid };
}
