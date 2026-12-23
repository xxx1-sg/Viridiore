/**
 * 后台看板用的聚合查询。
 *
 * Brier 分数是刻意放进去的：项目的台账体系（data/README.md）就是用 Brier
 * 衡量"概率说得准不准"，后台如果不显示它，看板就只是个计数器。
 */
function round4(n) {
  return Math.round(Number(n) * 10000) / 10000;
}

export async function overview(db) {
  const [mountainsRow, feedbackRow, byMode, byDate] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(published) AS published
         FROM mountains WHERE deleted_at IS NULL`
      )
      .first(),
    db.prepare('SELECT COUNT(*) AS n FROM feedback').first(),
    db
      .prepare(
        `SELECT mode,
                COUNT(*) AS n,
                SUM(observed) AS hit,
                AVG((predicted / 100.0 - observed) * (predicted / 100.0 - observed)) AS brier
         FROM feedback GROUP BY mode ORDER BY mode`
      )
      .all(),
    db
      .prepare(
        `SELECT date, COUNT(*) AS n FROM feedback GROUP BY date ORDER BY date DESC LIMIT 14`
      )
      .all()
  ]);

  const rows = (byMode?.results || []).map((r) => ({
    mode: r.mode,
    samples: r.n ?? 0,
    hits: r.hit ?? 0,
    hitRate: r.n ? round4((r.hit ?? 0) / r.n) : null,
    brier: r.brier == null ? null : round4(r.brier)
  }));

  const totalSamples = feedbackRow?.n ?? 0;
  const hits = rows.reduce((s, r) => s + r.hits, 0);
  // 按样本数加权的总体 Brier，避免小样本模式把整体分数带偏
  const weighted = rows.reduce((s, r) => s + (r.brier ?? 0) * r.samples, 0);

  return {
    mountains: {
      total: mountainsRow?.total ?? 0,
      published: mountainsRow?.published ?? 0
    },
    feedback: {
      total: totalSamples,
      hits,
      hitRate: totalSamples ? round4(hits / totalSamples) : null,
      brier: totalSamples ? round4(weighted / totalSamples) : null,
      modes: rows
    },
    byDate: (byDate?.results || []).map((r) => ({ date: r.date, n: r.n }))
  };
}