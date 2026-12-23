/**
 * 山峰的读写。
 * 公开接口只读已上架数据；后台接口能看全部、能改、能软删。
 */
import { nowIso, normalizeMountainInput, rowToMountain, toPublicMountain, changesOf } from '../db.js';
import { ApiError } from '../errors.js';

const COLUMNS =
  'id, name, area, elevation, lat, lon, difficulty, published, sort_order, payload, updated_at';

export async function listMountains(db, { includeUnpublished = false } = {}) {
  const where = includeUnpublished
    ? 'deleted_at IS NULL'
    : 'deleted_at IS NULL AND published = 1';
  const { results } = await db
    .prepare(
      `SELECT ${COLUMNS} FROM mountains WHERE ${where} ORDER BY sort_order ASC, name ASC`
    )
    .all();
  return (results || []).map(rowToMountain);
}

export async function getMountain(db, id) {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM mountains WHERE id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first();
  return row ? rowToMountain(row) : null;
}

/**
 * 新建或更新。用 ON CONFLICT 而不是「先查再写」，
 * 免得两个管理员同时编辑时互相覆盖掉对方的新建。
 */
export async function upsertMountain(db, input) {
  const m = normalizeMountainInput(input);
  const now = nowIso();

  await db
    .prepare(
      `INSERT INTO mountains (${COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         name       = excluded.name,
         area       = excluded.area,
         elevation  = excluded.elevation,
         lat        = excluded.lat,
         lon        = excluded.lon,
         difficulty = excluded.difficulty,
         published  = excluded.published,
         sort_order = excluded.sort_order,
         payload    = excluded.payload,
         updated_at = excluded.updated_at,
         deleted_at = NULL`
    )
    .bind(
      m.id,
      m.name,
      m.area,
      m.elevation,
      m.lat,
      m.lon,
      m.difficulty,
      m.published ? 1 : 0,
      m.sortOrder,
      m.payloadJson,
      now
    )
    .run();

  return getMountain(db, m.id);
}

/**
 * 软删。真删会让「这座山以前有没有被推荐过」这类问题查不清，
 * 而且客户端缓存里可能还留着它的引用。
 */
export async function deleteMountain(db, id) {
  const now = nowIso();
  const res = await db
    .prepare(
      `UPDATE mountains SET deleted_at = ?, published = 0, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`
    )
    .bind(now, now, id)
    .run();
  if (changesOf(res) === 0) throw new ApiError('not_found', 404, `没有这座山：${id}`);
  return true;
}

/** 批量导入（首次灌数据用）：一个事务里写完，避免灌一半留下半个库 */
export async function importMountains(db, inputs) {
  const stmts = [];
  const now = nowIso();
  for (const input of inputs) {
    const m = normalizeMountainInput(input);
    stmts.push(
      db
        .prepare(
          `INSERT INTO mountains (${COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name, area = excluded.area, elevation = excluded.elevation,
             lat = excluded.lat, lon = excluded.lon, difficulty = excluded.difficulty,
             payload = excluded.payload, updated_at = excluded.updated_at`
        )
        .bind(
          m.id,
          m.name,
          m.area,
          m.elevation,
          m.lat,
          m.lon,
          m.difficulty,
          m.published ? 1 : 0,
          m.sortOrder,
          m.payloadJson,
          now
        )
    );
  }
  if (stmts.length && typeof db.batch === 'function') await db.batch(stmts);
  else for (const s of stmts) await s.run();
  return stmts.length;
}

export { toPublicMountain };