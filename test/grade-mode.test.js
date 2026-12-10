/**
 * 分级与措辞的单元测试。
 *
 * 口径（v2.6.10 起）：
 * · 分级 gradeForMode = **相对排名**，阈值是各模式校准后分布的分位数
 *   （「值得去」= 前 15%），跨模式含义一致；
 * · 措辞 verdictForMode = **绝对概率**，固定 72/55/38/22 四档，与分级解耦。
 *
 * 因此「云海 6% 判值得去、措辞却是'不值得专程跑一趟'」是**预期行为**：
 * 前者说"这已是本模式前 15% 的日子"，后者说"绝对机会只有 6%"，两句都为真。
 *
 * 运行：node test/grade-mode.test.js（或 npm test）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gradeForMode,
  verdictForMode,
  verdictOf,
  assessDay,
  GRADE_THRESHOLDS,
  GRADE_QUANTILES
} from '../src/services/chase.js';

test('GRADE_THRESHOLDS：每个模式四档单调递减', () => {
  for (const mode of ['cloudsea', 'sunrise', 'stars']) {
    const t = GRADE_THRESHOLDS[mode];
    assert.ok(t.great > t.good, `${mode} great > good`);
    assert.ok(t.good >= t.fair, `${mode} good >= fair`);
    assert.ok(t.fair > t.poor, `${mode} fair > poor`);
  }
  const q = GRADE_QUANTILES;
  assert.ok(q.great > q.good && q.good > q.fair && q.fair > q.poor, '分位档位单调');
});

test('gradeForMode：云海按分位数分级（阈值 6/5/4/3）', () => {
  assert.equal(gradeForMode('cloudsea', 6).label, '值得去');
  assert.equal(gradeForMode('cloudsea', 5).label, '可以赌');
  assert.equal(gradeForMode('cloudsea', 4).label, '看运气');
  assert.equal(gradeForMode('cloudsea', 3).label, '别抱期待');
  assert.equal(gradeForMode('cloudsea', 2).label, '建议改期');
});

test('gradeForMode：日出按分位数分级（阈值 41/24/15/7）', () => {
  assert.equal(gradeForMode('sunrise', 41).label, '值得去');
  assert.equal(gradeForMode('sunrise', 24).label, '可以赌');
  assert.equal(gradeForMode('sunrise', 15).label, '看运气');
  assert.equal(gradeForMode('sunrise', 7).label, '别抱期待');
  assert.equal(gradeForMode('sunrise', 6).label, '建议改期');
});

test('gradeForMode：星空按分位数分级（阈值 29/16/4/3）', () => {
  assert.equal(gradeForMode('stars', 29).label, '值得去');
  assert.equal(gradeForMode('stars', 16).label, '可以赌');
  assert.equal(gradeForMode('stars', 4).label, '看运气');
  assert.equal(gradeForMode('stars', 3).label, '别抱期待');
  assert.equal(gradeForMode('stars', 2).label, '建议改期');
});

test('分级跨模式可比：同分位水平对应同级', () => {
  // 各模式的 great 阈值都取在 p85，所以"刚好达到 great"应当同为 'great'
  for (const mode of ['cloudsea', 'sunrise', 'stars']) {
    assert.equal(gradeForMode(mode, GRADE_THRESHOLDS[mode].great).tone, 'great');
    assert.equal(gradeForMode(mode, GRADE_THRESHOLDS[mode].poor - 1).tone, 'bad');
  }
});

test('verdictForMode：措辞只看绝对概率，与分级解耦', () => {
  assert.equal(verdictForMode('cloudsea', 72), '大概率能看到');
  assert.equal(verdictForMode('cloudsea', 55), '有一半以上把握');
  assert.equal(verdictForMode('cloudsea', 38), '要看运气');
  assert.equal(verdictForMode('cloudsea', 22), '机会不大');
  assert.equal(verdictForMode('cloudsea', 21), '不值得专程跑一趟');
  // 模式不影响措辞：同一个概率在三个模式下措辞必须一致
  for (const p of [10, 30, 60, 80]) {
    assert.equal(verdictForMode('cloudsea', p), verdictForMode('sunrise', p));
    assert.equal(verdictForMode('stars', p), verdictForMode('sunrise', p));
  }
});

test('解耦是刻意的：云海 6% 既"值得去"又"不值得专程跑一趟"', () => {
  assert.equal(gradeForMode('cloudsea', 6).tone, 'great');
  assert.equal(verdictForMode('cloudsea', 6), '不值得专程跑一趟');
});

test('verdictForMode 与 verdictOf 一致（措辞只有一个真源）', () => {
  for (const p of [2, 21, 22, 38, 54, 55, 71, 72, 96]) {
    assert.equal(verdictForMode('sunrise', p), verdictOf(p));
  }
});

test('assessDay：给出 probabilityRaw，且两条概率都落在 [2,96]', () => {
  const day = {
    dateObj: new Date(2026, 0, 10),
    date: '2026-01-10',
    min: 18,
    max: 26,
    humidity: 80,
    cloud: 60,
    cloudLow: 60,
    precip: 0,
    pop: 10,
    vis: 15,
    windScale: 2,
    soundings: {
      stationElevation: 100,
      t2m: 18,
      td2m: 16,
      cloudLow: 60,
      cloudMid: 20,
      cloudHigh: 10,
      rh850: 85,
      ws850: 4,
      t925: 16,
      z925: 850,
      t850: 12,
      z850: 1550
    }
  };
  const r = assessDay(day, 'cloudsea', {
    mountain: { name: '测试山', elevation: 900, valleyElevation: 100, lat: 22.6, lon: 114.1 }
  });

  assert.ok(r.probability >= 2 && r.probability <= 96, 'probability 在 [2,96]');
  assert.ok(r.probabilityRaw >= 2 && r.probabilityRaw <= 96, 'probabilityRaw 在 [2,96]');
  // 云海的 a<1，校准后不会高于原始概率
  assert.ok(r.probability <= r.probabilityRaw, '云海校准后不超过原始概率');
  // 措辞必须由绝对概率决定，而不是由 grade.tone 反查
  assert.equal(r.verdict, verdictOf(r.probability));
  // 分级必须由分位数阈值决定
  assert.equal(r.grade.tone, gradeForMode('cloudsea', r.probability).tone);
});