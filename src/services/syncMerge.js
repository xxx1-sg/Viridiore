/**
 * 同步的纯逻辑：合并、形状转换。
 *
 * 单独抽出来是因为这部分最容易出错（冲突判定、墓碑、字段类型），
 * 而它不需要 IndexedDB 也不需要网络——可以纯函数地测透。
 * 有 IO 的部分在 sync.js。
 */

/** 时间统一成毫秒数；服务器给 ISO 字符串，本地给毫秒数 */
export function ts(value) {
  if (value == null) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * 服务器记录 → 本地记录。
 * startedAt 在服务器上是 ISO 字符串，本地到处按毫秒数用（排序、格式化），必须转回来。
 */
export function toLocalRecord(remote) {
  return {
    id: remote.id,
    name: remote.name || '未命名轨迹',
    points: Array.isArray(remote.points) ? remote.points : [],
    stats: remote.stats && typeof remote.stats === 'object' ? remote.stats : {},
    startedAt: ts(remote.startedAt) || Date.now(),
    endedAt: ts(remote.endedAt) || null,
    note: typeof remote.note === 'string' ? remote.note : '',
    updatedAt: ts(remote.updatedAt) || Date.now()
  };
}

/** 本地记录 → 服务器记录。老数据没有 updatedAt，用 endedAt/startedAt 兜底 */
export function toServerTrail(local) {
  return {
    id: local.id,
    name: local.name,
    startedAt: local.startedAt,
    updatedAt: ts(local.updatedAt) || ts(local.endedAt) || ts(local.startedAt) || Date.now(),
    points: local.points,
    stats: local.stats,
    endedAt: local.endedAt,
    note: local.note
  };
}

/** 墓碑 → 服务器记录（用 deletedAt 表达删除） */
export function tombstoneToServer(tomb) {
  return {
    id: tomb.id,
    updatedAt: ts(tomb.deletedAt) || Date.now(),
    deletedAt: ts(tomb.deletedAt) || Date.now()
  };
}

/**
 * 合并本地与远端，产出三份清单：
 *   upserts —— 要写进本地的（远端更新或本地没有）
 *   deletes —— 要从本地删掉的（远端有墓碑）
 *   pushes  —— 要推给服务器的（本地有而远端没有，或本地更新更晚）
 *
 * 冲突一律「后写覆盖」（比较 updatedAt，不比较到达顺序）。
 */
export function mergeTrails(localList = [], remoteList = []) {
  const local = new Map((localList || []).map((t) => [t.id, t]));
  const remote = new Map((remoteList || []).map((t) => [t.id, t]));

  const upserts = [];
  const deletes = [];
  const pushes = [];

  for (const [id, r] of remote) {
    const l = local.get(id);
    if (r.deletedAt) {
      // 服务器说删了：本地有就删掉
      if (l) deletes.push(id);
      continue;
    }
    if (!l || ts(r.updatedAt) > ts(l.updatedAt)) upserts.push(r);
  }

  for (const [id, l] of local) {
    const r = remote.get(id);
    if (!r) {
      pushes.push(l);
      continue;
    }
    // 服务器上是墓碑、但本地这条更新（比如刚重新保存过）→ 让它复活
    if (!r.deletedAt && ts(l.updatedAt) > ts(r.updatedAt)) pushes.push(l);
  }

  return { upserts, deletes, pushes };
}