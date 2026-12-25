/**
 * 台账统计工具：bootstrap 置信区间。
 *
 * 记分牌只报一个点估计（Brier / 命中率）容易被误读成"就是这个数"。
 * 加了区间才诚实：几百条样本的 Brier，其 95% CI 往往宽到 ±0.02 以上。
 * 固定随机种子 → 每次生成同一份 README 数字不变，避免 CI 抖动造成无意义 diff。
 */

const DEFAULT_SEED = 20260101;

/** mulberry32：小而稳的可复现伪随机数（无依赖） */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * 均值的百分比 bootstrap 置信区间。
 * @param {number[]} values
 * @param {{iters?:number, seed?:number, alpha?:number}} [opts]
 * @returns {null | {mean:number, lo:number, hi:number, n:number, iters:number}}
 */
export function bootstrapMeanCI(values, { iters = 1000, seed = DEFAULT_SEED, alpha = 0.05 } = {}) {
  const nums = (values || []).map(Number).filter((v) => Number.isFinite(v));
  if (!nums.length) return null;
  const mean = nums.reduce((s, v) => s + v, 0) / nums.length;
  if (nums.length === 1) return { mean, lo: mean, hi: mean, n: 1, iters: 0 };

  const rand = mulberry32(seed);
  const n = nums.length;
  const stats = [];
  for (let b = 0; b < iters; b += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += nums[Math.floor(rand() * n)];
    stats.push(sum / n);
  }
  stats.sort((a, b) => a - b);
  return {
    mean,
    lo: quantile(stats, alpha / 2),
    hi: quantile(stats, 1 - alpha / 2),
    n,
    iters
  };
}

/**
 * Brier 分数的 bootstrap 置信区间。
 * @param {Array<{probability:number, observed:number}>} rows 概率是 0–100
 */
export function bootstrapBrierCI(rows, { iters = 1000, seed = DEFAULT_SEED, alpha = 0.05 } = {}) {
  const errs = (rows || [])
    .map((r) => {
      const p = Number(r.probability) / 100;
      const y = Number(r.observed);
      if (!Number.isFinite(p) || !Number.isFinite(y)) return null;
      return (p - y) ** 2;
    })
    .filter((v) => v !== null);
  const ci = bootstrapMeanCI(errs, { iters, seed, alpha });
  if (!ci) return null;
  return { point: ci.mean, lo: ci.lo, hi: ci.hi, n: ci.n, iters: ci.iters, alpha };
}

/** Wilson 比例置信区间：命中率这种 0–1 比例，小样本下比正态近似更稳 */
export function wilsonCI(k, n, z = 1.959963984540054) {
  if (!n) return null;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { p, lo: Math.max(0, center - half), hi: Math.min(1, center + half), n };
}
