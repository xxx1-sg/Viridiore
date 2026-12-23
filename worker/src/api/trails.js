/**
 * 轨迹同步。
 *
 * 冲突策略是「后写覆盖」（LWW），按 updatedAt 比较，不是按到达顺序。
 * 对单人、多设备的场景够用：两台机器同时改同一条轨迹的概率极低，
 * 真撞上了，留下较新的那份比留下一份冲突副本更符合直觉。
 *
 * 删除用墓碑（deleted_at）表达，不真删行：否则 A 设备删掉的轨迹
 * 会被 B 设备当成"服务器没有"而重新上传回来。
 */
import { ApiError } from '../errors.js';
import { changesOf } from '../db.js';

const MAX_BATCH = 50;
const MAX_TRAILS = 200;
const MAX_PAYLOAD_BYTES = 512 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** 时间统一成 ISO 字符串：D1 里按字符串比较大小，格式混用会排错 */
function toIso(value) {
  if (value == null || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(String(value));
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export function normalizeTrail(raw = {}) {
  const id = String(raw.id ?? '').trim();
  if (!ID_RE.test(id)) {
    throw new ApiError('bad_trail_id', 400, `轨迹 id 不合法（只允许字母数字下划线短横线）：${id}`);
  }

  const updatedAt = toIso(raw.updatedAt ?? raw.updated_at);
  if (!updatedAt) {
    throw new ApiError('bad_updated_at', 400, '缺少 updatedAt（毫秒时间戳或 ISO 字符串都行）');
  }

  // 列字段之外的（points / stats / endedAt / note …）原样进 payload
  const payload = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'id' || k === 'name' || k === 'startedAt' || k === 'updatedAt' || k === 'deletedAt') continue;
    payload[k] = v;
  }

  const payloadJson = JSON.stringify(payload);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    throw new ApiError('payload_too_large', 413, `单条轨迹超过 ${MAX_PAYLOAD_BYTES / 1024} KB`);
  }

  return {
    id,
    name: String(raw.name ?? '').slice(0, 80) || null,
    startedAt: toIso(raw.startedAt),
    updatedAt,
    deletedAt: toIso(raw.deletedAt),
    bytes: payloadJson.length,
    payloadJson
  };
}

function rowToTrail(row) {
  let payload = {};
  try {
    payload = JSON.parse(row.payload) || {};
  } catch {
    payload = {};
  }
  const out = {
    ...payload,
    id: row.id,
    name: row.name || payload.name || '未命名轨迹',
    startedAt: row.started_at,
    updatedAt: row.updated_at
  };
  if (row.deleted_at) out.deletedAt = row.deleted_at;
  return out;
}

export async function listTrails(db, accountId, since) {
  const sinceIso = since ? toIso(since) : null;
  const sql = sinceIso
    ? `SELECT id, name, started_at, updated_at, deleted_at, payload
       FROM trails WHERE account_id = ? AND updated_at > ? ORDER BY updated_at ASC`
    : `SELECT id, name, started_at, updated_at, deleted_at, payload
       FROM trails WHERE account_id = ? ORDER BY updated_at ASC`;
  const stmt = db.prepare(sql);
  const { results } = sinceIso ? await stmt.bind(accountId, sinceIso).all() : await stmt.bind(accountId).all();
  return (results || []).map(rowToTrail);
}

export async function upsertTrails(db, accountId, items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ApiError('empty_batch', 400, 'items 不能为空');
  }
  if (items.length > MAX_BATCH) {
    throw new ApiError('batch_too_large', 413, `一次最多上传 ${MAX_BATCH} 条`);
  }

  const normalized = items.map(normalizeTrail);

  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM trails WHERE account_id = ? AND deleted_at IS NULL')
    .bind(accountId)
    .first();
  const live = row?.n ?? 0;
  const incoming = normalized.filter((t) => !t.deletedAt).length;
  if (live + incoming > MAX_TRAILS) {
    throw new ApiError('quota_exceeded', 413, `单账号最多 ${MAX_TRAILS} 条轨迹，请先清理`);
  }

  let applied = 0;
  let skipped = 0;

  for (const t of normalized) {
    const res = await db
      .prepare(
        `INSERT INTO trails (account_id, id, name, started_at, updated_at, deleted_at, bytes, payload)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(account_id, id) DO UPDATE SET
           name       = excluded.name,
           started_at = excluded.started_at,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           bytes      = excluded.bytes,
           payload    = excluded.payload
         WHERE excluded.updated_at > trails.updated_at`
      )
      .bind(
        accountId,
        t.id,
        t.name,
        t.startedAt,
        t.updatedAt,
        t.deletedAt,
        t.bytes,
        t.payloadJson
      )
      .run();
    if (changesOf(res) > 0) applied += 1;
    else skipped += 1; // 服务端已有更新或同样新的版本
  }

  return { applied, skipped, total: normalized.length };
}

export async function deleteTrail(db, accountId, id) {
  const now = new Date().toISOString();
  const res = await db
    .prepare(
      `UPDATE trails SET deleted_at = ?, updated_at = ?
       WHERE account_id = ? AND id = ? AND deleted_at IS NULL`
    )
    .bind(now, now, accountId, id)
    .run();
  if (changesOf(res) === 0) throw new ApiError('not_found', 404, `没有这条轨迹：${id}`);
  return { ok: true, id, deletedAt: now };
}