/**
 * 台账 · 回测校准分析
 *
 * 从 data/verified/*.json 学习每种模式的系统性偏差，拟合一个**保序**的概率校准：
 *     p_calibrated = sigmoid( a * logit(p_model) + b )     (a ≥ 0，保持排序)
 * 并报告校准前后的 Brier，以及「恒定基准率」的 Brier 作对照。
 *
 * 为什么要保序：首轮回测里云海 AUC≈0.77（因子有区分度）但概率高估；
 * 星空 AUC≈0.35（方向存疑）。直接加常数会把云海的真信号一起砸掉。
 *
 * 用法：
 *   node scripts/forecast/calibrate.mjs                    # 读 data/verified
 *   node scripts/forecast/calibrate.mjs --dir .tmp/verified
 *   node scripts/forecast/calibrate.mjs --write            # 写 data/calibration.json
 *
 * 口径：真值是 ERA5 再分析判定的「气象条件成立」，与用户打卡（basis:user）分开。
 */
import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson, ROOT, RULE_VERSION, log } from './lib.mjs';
import { sigmoid, logit, clamp } from '../../src/services/atmos.js';
import { GRADE_QUANTILES } from '../../src/services/chase.js';

const MIN_SAMPLES = 100;

/** 校准至少要有 3 个月覆盖，否则拟合的是"某个月的偏差"，外推到全年就是灾难 */
const MIN_MONTHS = 3;

/**
 * 云层几何在 v2.4.1 修过一个结构性 bug（用格点海拔起算云底，导致梧桐山
 * 「云顶低于山顶」永不成立）。修复前后的原始概率不是同一个模型，
 * 混在一起拟合等于用两种尺子量同一批数据。
 */
const MIN_MODEL_VERSION = '2.4.1';

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const fixed = (v, n = 3) => (v == null ? '—' : Number(v).toFixed(n));

/**
 * 校准的输入**必须是原始概率**。
 * 新记录带 probabilityRaw（v2.6.9 起 collect 落盘）；历史记录只有 probability，
 * 而当时线上尚未应用校准，所以它就是原始概率。
 */
const base = (r) => clamp(Number(r.probabilityRaw ?? r.probability) / 100, 0.02, 0.96);
const apply = (p, a, b) => clamp(sigmoid(a * logit(p) + b), 0.02, 0.96);

/** 版本号比较：把 "2.6.10" 与 "2.4.1" 正确排序（不能字符串比） */
function versionGte(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

function brier(rows, a, b) {
  if (!rows.length) return null;
  return rows.reduce((s, r) => s + (apply(base(r), a, b) - r.observed) ** 2, 0) / rows.length;
}

/** AUC：判断因子是否有区分度（0.5≈随机，<0.5 说明方向反了） */
function auc(rows) {
  const pos = rows.filter((r) => r.observed).map(base);
  const neg = rows.filter((r) => !r.observed).map(base);
  if (!pos.length || !neg.length) return null;
  let w = 0;
  for (const p of pos)
    for (const q of neg) {
      if (p > q) w += 1;
      else if (p === q) w += 0.5;
    }
  return w / (pos.length * neg.length);
}

/** 网格拟合 (a,b)，a 限制在 [0,2] 保持单调；a=0 表示退化为常数（纯基准率） */
function fit(rows) {
  let best = { a: 1, b: 0, brier: brier(rows, 1, 0) };
  for (let a = 0; a <= 2.0001; a += 0.05) {
    for (let b = -3; b <= 3.0001; b += 0.05) {
      const v = brier(rows, a, b);
      if (v < best.brier)
        best = { a: Math.round(a * 100) / 100, b: Math.round(b * 100) / 100, brier: v };
    }
  }
  return best;
}

/**
 * 分级阈值 = 校准后概率分布的固定分位数。
 * 「值得去」= 前 15%、「可以赌」= 前 30%、「看运气」= 前 45% 之外、「别抱期待」= 前 75% 之外。
 * 这样同一个词在各模式下含义一致（都表示"本模式历史排名的前百分之几"），
 * 不再需要"云海 30% 就算值得去、日出要 72%"这种不可比的缩放。
 */
function gradeQuantiles(rows, a, b) {
  const vals = rows
    .map((r) => Math.round(apply(base(r), a, b) * 100))
    .sort((x, y) => x - y);
  const q = (p) => vals[Math.min(vals.length - 1, Math.floor(vals.length * p))];
  return {
    great: q(GRADE_QUANTILES.great),
    good: q(GRADE_QUANTILES.good),
    fair: q(GRADE_QUANTILES.fair),
    poor: q(GRADE_QUANTILES.poor)
  };
}

/** 分桶校准的默认档位：3 / 6 / 12 个月，用来观察"样本越厚、参数越稳" */
export const MONTH_BUCKETS = [3, 6, 12];

/**
 * 按「覆盖月数」分桶校准（纯函数，便于单测）。
 *
 * 每档 k 取**最近 k 个自然月**的样本分别拟合一套 platt / 分位数 / Brier：
 *   · 月数不足 k，或该模式样本 < minSamples → 标 insufficient，并沿用上一版参数
 *     （不静默丢掉，也不假装是新拟合）；
 *   · 满足条件才真正重估。
 * 这样能直观看出"只覆盖 3 个月 vs 攒够 12 个月"参数是否漂移，为长期上规模做背书。
 *
 * @param {Map<string, Array>} rowsByMode  各模式的带标签记录
 * @param {string[]} monthList   YYYY-MM 列表（不用排序，函数内会排）
 * @param {{prevPlatt?:object, minSamples?:number, sizes?:number[]}} [opts]
 */
export function computeMonthBuckets(rowsByMode, monthList, opts = {}) {
  const { prevPlatt = null, minSamples = MIN_SAMPLES, sizes = MONTH_BUCKETS } = opts;
  const months = [...new Set(monthList)].sort();
  const result = {};

  for (const k of sizes) {
    const window = months.slice(-k);
    const enough = months.length >= k;
    const bucket = { required: k, monthsAvailable: months.length, months: window, modes: {} };

    for (const mode of ['cloudsea', 'sunrise', 'stars']) {
      const all = rowsByMode.get(mode) || [];
      const set = new Set(window);
      const rows = all.filter((r) => set.has(String(r.date).slice(0, 7)));
      const carried = prevPlatt?.[mode] ?? null;

      if (!enough) {
        bucket.modes[mode] = {
          insufficient: true,
          reason: `仅 ${months.length} 个月 < ${k}`,
          n: rows.length,
          platt: carried,
          reusedPrevious: !!carried
        };
        continue;
      }
      if (rows.length < minSamples) {
        bucket.modes[mode] = {
          insufficient: true,
          reason: `样本 ${rows.length} < ${minSamples}`,
          n: rows.length,
          platt: carried,
          reusedPrevious: !!carried
        };
        continue;
      }

      const best = fit(rows);
      bucket.modes[mode] = {
        insufficient: false,
        n: rows.length,
        platt: { a: best.a, b: best.b },
        brierBefore: brier(rows, 1, 0),
        brierAfter: best.brier,
        auc: auc(rows),
        gradeQuantiles: gradeQuantiles(rows, best.a, best.b)
      };
    }
    result[k] = bucket;
  }
  return result;
}

async function main() {
  const dir = path.resolve(arg('--dir', path.join(ROOT, 'data', 'verified')));
  const write = process.argv.includes('--write');
  const force = process.argv.includes('--force');
  const includeOld = process.argv.includes('--all-versions');
  const minVersion = arg('--min-version', MIN_MODEL_VERSION);
  const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json')).sort();
  if (!files.length) {
    log(`没有找到对账文件：${dir}`);
    return;
  }

  // 规则口径升级（如 RULE_VERSION +1）会把部分模式的历史样本整批排除。
  // 此时若直接丢弃该模式参数，线上会突然退化成"未校准"。改为沿用上一版参数，
  // 但显式标记 stale，等重新对账后再重估——既不断供，也不假装是新拟合结果。
  const prevCalibration = await readJson(path.join(ROOT, 'data', 'calibration.json'), null);
  const staleModes = [];

  const rowsByMode = new Map();
  const versions = {};
  const months = new Set();
  let all = 0;
  let skippedVersion = 0;
  for (const f of files) {
    const v = await readJson(path.join(dir, f));
    for (const e of v?.entries || []) {
      // 星空 RULE_VERSION 2 之前口径不同，排除旧记录
      if (e.mode === 'stars' && (e.ruleVersion ?? 1) < RULE_VERSION) continue;

      /*
       * 版本分桶：云层几何在 2.4.1 修过结构性 bug，修复前后的 probability 不是
       * 同一个模型产出的，混在一起拟合适得其反。默认剔除更早的版本，
       * --all-versions 可关掉（仅用于对照分析）。
       */
      const mv = e.modelVersion ?? '0.0.0';
      if (!includeOld && !versionGte(mv, minVersion)) {
        skippedVersion += 1;
        continue;
      }
      versions[mv] = (versions[mv] || 0) + 1;
      months.add(String(e.date).slice(0, 7));

      all += 1;
      if (!rowsByMode.has(e.mode)) rowsByMode.set(e.mode, []);
      rowsByMode.get(e.mode).push(e);
    }
  }

  const monthList = [...months].sort();
  const enoughMonths = monthList.length >= MIN_MONTHS;

  log(
    `读取 ${files.length} 天，可用 ${all} 条（${files[0].slice(0, 10)} ~ ${files[files.length - 1].slice(0, 10)}）`
  );
  log(`覆盖月份 ${monthList.length} 个：${monthList.join(', ') || '—'}`);
  log(`模型版本：${Object.keys(versions).sort().join(', ') || '—'}`);
  if (skippedVersion) log(`已按 --min-version ${minVersion} 剔除旧版本样本 ${skippedVersion} 条`);

  const noRaw = [...rowsByMode.values()].reduce(
    (s, rs) => s + rs.filter((r) => !Number.isFinite(Number(r.probabilityRaw))).length,
    0
  );
  if (noRaw)
    log(
      `注：${noRaw} 条历史记录没有 probabilityRaw，回落到 probability（当时线上尚未应用校准，即原始概率）`
    );
  log('');
  log(
    '| 模式 | 样本 | 基准率 | 平均预测 | AUC | Brier(前) | 拟合 a | 拟合 b | Brier(后) | 恒定基准 Brier |'
  );
  log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');

  const platt = {};
  const detail = {};
  const quantiles = {};

  for (const mode of ['cloudsea', 'sunrise', 'stars']) {
    const rows = rowsByMode.get(mode) || [];
    if (!rows.length) {
      // 规则口径升级后该模式样本被整批排除：沿用上一版参数并标记 stale
      const carried = prevCalibration?.platt?.[mode];
      if (carried) {
        platt[mode] = { ...carried };
        quantiles[mode] = prevCalibration?.gradeQuantiles?.[mode] ?? null;
        detail[mode] = {
          ...(prevCalibration?.detail?.[mode] || {}),
          stale: true,
          staleReason: `RULE_VERSION ${RULE_VERSION} 下无可用样本，沿用上一版参数，待重新对账后重估`
        };
        staleModes.push(mode);
      }
      continue;
    }
    const n = rows.length;
    const br = rows.reduce((s, r) => s + r.observed, 0) / n;
    const meanPred = rows.reduce((s, r) => s + base(r), 0) / n;
    const before = brier(rows, 1, 0);
    const constBrier = rows.reduce((s, r) => s + (br - r.observed) ** 2, 0) / n;

    if (n < MIN_SAMPLES) {
      const carried = prevCalibration?.platt?.[mode];
      let note = '样本不足';
      if (carried) {
        // 沿用上一版参数：不静默丢弃，也不假装是新拟合
        platt[mode] = { ...carried };
        quantiles[mode] = prevCalibration?.gradeQuantiles?.[mode] ?? null;
        detail[mode] = {
          ...(prevCalibration?.detail?.[mode] || {}),
          stale: true,
          staleReason: `RULE_VERSION ${RULE_VERSION} 下可用样本不足（${n} < ${MIN_SAMPLES}），沿用上一版参数，待重新对账后重估`,
        };
        staleModes.push(mode);
        note = '样本不足（沿用旧参数 · stale）';
      }
      log(
        `| ${mode} | ${n} | ${pct(br)} | ${pct(meanPred)} | — | ${fixed(before)} | — | — | — | ${note} |`
      );
      continue;
    }
    const best = fit(rows);
    platt[mode] = { a: best.a, b: best.b };
    const aucVal = auc(rows);
    quantiles[mode] = gradeQuantiles(rows, best.a, best.b);
    detail[mode] = {
      n,
      baseRate: br,
      meanPredicted: meanPred,
      auc: aucVal,
      brierBefore: before,
      brierAfter: best.brier,
      constBrier,
      gradeQuantiles: quantiles[mode],
      stale: false
    };
    log(
      `| ${mode} | ${n} | ${pct(br)} | ${pct(meanPred)} | ${fixed(aucVal)} | ${fixed(before)} | ${best.a} | ${best.b} | ${fixed(best.brier)} | ${fixed(constBrier)} |`
    );
  }

  log('');
  log('拟合结果（写入 data/calibration.json）：');
  log(JSON.stringify(platt, null, 2));
  log('分级阈值（= 校准后分布的分位数，需手工同步到 chase.js 的 GRADE_THRESHOLDS）：');
  log(JSON.stringify(quantiles, null, 2));

  // 分桶校准：看"覆盖 3 / 6 / 12 个月"时参数是否稳定，为长期背书
  const buckets = computeMonthBuckets(rowsByMode, monthList, {
    prevPlatt: prevCalibration?.platt ?? null
  });
  log('\n分桶校准（最近 N 个月）：');
  for (const k of MONTH_BUCKETS) {
    const b = buckets[k];
    const parts = ['cloudsea', 'sunrise', 'stars'].map((m) => {
      const x = b.modes[m];
      return x?.insufficient ? `${m}=不足` : `${m}=a${x.platt.a}/b${x.platt.b}`;
    });
    log(`  ${k} 月：覆盖 ${b.monthsAvailable} 个月 → ${parts.join('、')}`);
  }

  if (!enoughMonths && !force) {
    log(
      `\n未写入：仅覆盖 ${monthList.length} 个月（要求 ≥ ${MIN_MONTHS}）。` +
        `\n单月样本拟合出的是"这个月的偏差"，外推到全年不可靠；确需覆盖请加 --force。`
    );
    return;
  }

  if (write) {
    const out = path.join(ROOT, 'data', 'calibration.json');
    await writeJson(out, {
      kind: 'calibration',
      generatedAt: new Date().toISOString(),
      basis: 'reanalysis',
      samples: all,
      days: files.length,
      monthsCovered: monthList,
      minModelVersion: includeOld ? null : minVersion,
      modelVersions: versions,
      baseField: 'probabilityRaw（缺失时回落 probability）',
      window: { from: files[0].slice(0, 10), to: files[files.length - 1].slice(0, 10) },
      form: 'p_calibrated = sigmoid(a * logit(p_model) + b)，a≥0 保持排序',
      platt,
      gradeQuantiles: quantiles,
      detail,
      /** 按覆盖月数（最近 3 / 6 / 12 个月）分桶校准，观察参数随样本厚度的稳定性 */
      buckets,
      /** 规则口径升级后样本被剔除、沿用上一版参数的模式；待重新对账后重估 */
      staleModes,
      /** 这些维度无法用再分析验证，不能当作"已验证"来宣传 */
      unvalidated: ['inv'],
      monthsGuard: enoughMonths
        ? null
        : `仅 ${monthList.length} 个月（< ${MIN_MONTHS}），以 --force 写入，外推风险自负`,
      note: '由 scripts/forecast/calibrate.mjs 从 data/verified 拟合；覆盖月份不足 3 个时默认拒绝写盘。'
    });
    log(`\n写入 ${out}`);
  }
}

// 仅在直接运行时执行；被单测 import 时不跑（避免读盘 + 网格拟合拖慢测试）
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main().catch((err) => {
    console.error('校准分析失败：', err);
    process.exit(1);
  });
}
