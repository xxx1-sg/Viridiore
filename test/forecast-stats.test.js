/**
 * 台账统计工具 —— bootstrap 置信区间可复现、点估计正确、区间包住均值。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bootstrapMeanCI,
  bootstrapBrierCI,
  wilsonCI,
  mulberry32
} from '../scripts/forecast/stats.mjs';

test('mulberry32：固定种子可复现，输出在 [0,1)', () => {
  const a = mulberry32(123);
  const b = mulberry32(123);
  for (let i = 0; i < 5; i += 1) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
});

test('bootstrapMeanCI：同种子结果一致，区间包住均值', () => {
  const vals = [0.1, 0.2, 0.15, 0.3, 0.05, 0.25, 0.2, 0.18];
  const a = bootstrapMeanCI(vals, { iters: 500, seed: 42 });
  const b = bootstrapMeanCI(vals, { iters: 500, seed: 42 });
  assert.deepEqual(a, b);
  assert.ok(a.lo <= a.mean && a.mean <= a.hi);
});

test('bootstrapBrierCI：点估计等于直接算的 Brier', () => {
  const rows = [
    { probability: 80, observed: 1 },
    { probability: 20, observed: 0 },
    { probability: 50, observed: 1 }
  ];
  const ci = bootstrapBrierCI(rows, { iters: 300, seed: 7 });
  const expect = ((0.8 - 1) ** 2 + (0.2 - 0) ** 2 + (0.5 - 1) ** 2) / 3;
  assert.ok(Math.abs(ci.point - expect) < 1e-9);
  assert.ok(ci.lo <= ci.point && ci.point <= ci.hi);
  assert.equal(ci.n, 3);
});

test('bootstrapBrierCI：空输入返回 null', () => {
  assert.equal(bootstrapBrierCI([]), null);
  assert.equal(bootstrapMeanCI([]), null);
});

test('wilsonCI：命中 0 / 全中 时区间仍落在 [0,1]', () => {
  const z0 = wilsonCI(0, 10);
  assert.ok(z0.lo >= 0 && z0.hi > 0 && z0.hi < 1);
  const zf = wilsonCI(10, 10);
  assert.ok(zf.lo > 0 && zf.lo < 1 && zf.hi <= 1);
  assert.equal(wilsonCI(0, 0), null);
});
