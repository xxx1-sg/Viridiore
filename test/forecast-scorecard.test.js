/**
 * 回测记分牌 —— 置信区间 / 覆盖月份 / 逆温验证状态。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderScorecard, SCORECARD_START, SCORECARD_END } from '../scripts/forecast/scorecard.mjs';

test('renderScorecard：带 CI / 覆盖月份 / 逆温交叉核验时正确地渲染', () => {
  const md = renderScorecard({
    totals: { forecastEntries: 10, verifiedEntries: 100, days: 5, pendingDays: 0 },
    brier: 0.12,
    hitRate: 0.4,
    brierCI: { lo: 0.1, hi: 0.14, iters: 1000, n: 100 },
    hitRateCI: { lo: 0.31, hi: 0.49, n: 100 },
    monthsCovered: ['2026-11', '2026-12'],
    inversion: {
      reanalysisValidated: false,
      scope: ['pressure_level_temperature'],
      crossCheck: { source: 'ecmwf_ifs025_archive', available: 80, total: 100 }
    },
    asOf: '2026-12-23'
  });
  assert.ok(md.startsWith(SCORECARD_START));
  assert.ok(md.trimEnd().endsWith(SCORECARD_END));
  assert.match(md, /Brier 95% CI/);
  assert.match(md, /0\.100 – 0\.140/);
  assert.match(md, /命中率 95% CI/);
  assert.match(md, /覆盖月份 \| 2 个/);
  assert.match(md, /模式归档交叉核验（80\/100）/);
});

test('renderScorecard：无 brierCI 但有 recent 明细时回退 bootstrap', () => {
  const recent = [];
  for (let i = 0; i < 20; i += 1) {
    recent.push({ probability: 50 + (i % 5) * 10, observed: i % 2 });
  }
  const md = renderScorecard({ totals: {}, brier: 0.2, hitRate: 0.5, recent });
  assert.match(md, /Brier 95% CI/);
});

test('renderScorecard：逆温已验证时不出现「未经再分析验证」', () => {
  const md = renderScorecard({
    totals: {},
    brier: 0.1,
    hitRate: 0.3,
    inversion: { reanalysisValidated: true, scope: [], crossCheck: null }
  });
  assert.match(md, /逆温验证 \| 已验证/);
  assert.doesNotMatch(md, /未经再分析验证/);
});
