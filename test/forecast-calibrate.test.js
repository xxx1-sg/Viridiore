/**
 * 分桶校准 —— computeMonthBuckets 纯函数：月数/样本是否足、不足时沿用上一版参数。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMonthBuckets } from '../scripts/forecast/calibrate.mjs';

const sampleRows = (dates, mode = 'cloudsea') =>
  dates.map((date, i) => ({ mode, date, probability: 55, observed: i % 2 }));

test('computeMonthBuckets：月数够 + 样本足 → 给出可用的 platt', () => {
  const dates = [
    '2026-11-01',
    '2026-11-15',
    '2026-11-20',
    '2026-12-01',
    '2026-12-15',
    '2026-12-20',
    '2027-01-01',
    '2027-01-15'
  ];
  const buckets = computeMonthBuckets(new Map([['cloudsea', sampleRows(dates)]]), [
    '2026-11',
    '2026-12',
    '2027-01'
  ], { minSamples: 5 });
  const cell = buckets[3].modes.cloudsea;
  assert.equal(cell.insufficient, false);
  assert.ok(cell.platt.a >= 0, '保序：a ≥ 0');
  assert.ok(Number.isFinite(cell.platt.b));
  assert.ok(Number.isFinite(cell.brierAfter));
  assert.equal(cell.n, 8);
  assert.equal(buckets[3].monthsAvailable, 3);
});

test('computeMonthBuckets：月数不足 → insufficient 且沿用上一版 platt', () => {
  const prevPlatt = {
    cloudsea: { a: 0.35, b: -2.35 },
    sunrise: { a: 1.85, b: -0.15 },
    stars: { a: 1.25, b: -0.6 }
  };
  const buckets = computeMonthBuckets(
    new Map([['cloudsea', sampleRows(['2026-11-05', '2026-11-06'])]]),
    ['2026-11'],
    { prevPlatt }
  );
  const cell = buckets[3].modes.cloudsea;
  assert.equal(cell.insufficient, true);
  assert.deepEqual(cell.platt, prevPlatt.cloudsea);
  assert.equal(cell.reusedPrevious, true);
});

test('computeMonthBuckets：月数够但样本不足 → insufficient', () => {
  const buckets = computeMonthBuckets(
    new Map([['cloudsea', sampleRows(['2026-11-05', '2026-12-06'])]]),
    ['2026-11', '2026-12', '2027-01'],
    { minSamples: 5 }
  );
  const cell = buckets[3].modes.cloudsea;
  assert.equal(cell.insufficient, true);
  assert.match(cell.reason, /样本/);
});
