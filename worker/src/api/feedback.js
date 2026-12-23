/**
 * 反馈样本的写入与聚合。
 *
 * 校验直接复用 src/services/feedback.js 里的匿名白名单函数——
 * 那一份是「只保留 7 个字段、其余一律丢弃」的唯一权威，
 * 在这里照抄一份迟早会漂移，而漂移的代价是把用户数据带出边界。
 */
import { isValidSample, toAnonymousSample } from '../../../src/services/feedback.js';
import { ApiError } from '../errors.js';
import { changesOf } from '../db.js';

export async function addFeedback(db, raw) {
  /*
   * observed 必须先严格校验再交给 toAnonymousSample：
   * 那个函数做的是 `observed ? 1 : 0` 的真值收敛（App 内部用着顺手），
   * 放在 API 边界上就成了「传 5 也当成"成立"」——写错的客户端永远不会被提醒。
   */
  const observedRaw = raw?.observed;
  if (
    observedRaw !== undefined &&
    observedRaw !== 0 &&
    observedRaw !== 1 &&
    observedRaw !== true &&
    observedRaw !== false
  ) {
    throw new ApiError('invalid_sample', 400, 'observed 只能是 0 或 1');
  }

  const sample = toAnonymousSample(raw);
  if (!isValidSample(sample)) {
    throw new ApiError(
      'invalid_sample',
      400,
      '样本字段不合法：只接受 mountainId / mode / date / predicted(0-100) / observed(0|1) / source / ts'
    );
  }

  const receivedAt = new Date().toISOString();
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO feedback
         (mountain_id, mode, date, predicted, observed, source, ts, received_at)
       VALUES (?,?,?,?,?,?,?,?)`
    )
    .bind(
      sample.mountainId,
      sample.mode,
      sample.date,
      sample.predicted,
      sample.observed,
      sample.source || 'live',
      sample.ts,
      receivedAt
    )
    .run();

  // 客户端离线时会重发，重复样本不算错误，只是不重复计数
  const accepted = changesOf(res) > 0;
  return { accepted, duplicate: !accepted };
}

export async function listFeedback(db, limit = 50) {
  const n = Math.min(500, Math.max(1, Number(limit) || 50));
  const { results } = await db
    .prepare(
      `SELECT id, mountain_id, mode, date, predicted, observed, source, ts, received_at
       FROM feedback ORDER BY received_at DESC LIMIT ?`
    )
    .bind(n)
    .all();
  return (results || []).map((r) => ({
    id: r.id,
    mountainId: r.mountain_id,
    mode: r.mode,
    date: r.date,
    predicted: r.predicted,
    observed: r.observed,
    source: r.source,
    ts: r.ts,
    receivedAt: r.received_at
  }));
}