/**
 * 追光：把真实预报折算成"能不能看到"的概率
 *
 * 三个刻意的设计选择：
 *
 * 1. 输出概率，不输出评分。
 *    100 分制用户不信，也没法验证；"72%"可以被下一次出行证伪，
 *    能被证伪的数字才有资格叫预测。
 *
 * 2. 从基准率出发，而不是从 0 开始加分。
 *    云海在华南是季节性现象（11—3 月为主），不问月份的模型都是耍流氓。
 *    先验取该月历史基准率，再用当日物理证据在 log-odds 上做加减。
 *
 * 3. 每一项加减都能追到某个真实观测量。
 *    v2.2 起不再有"代理指标"：云底由 API 给的真实露点算 LCL，
 *    逆温由 925 / 850 hPa 的实际温度直减率判定，层厚由低云量与
 *    850 hPa 湿度给出。任何一个数字被质疑，都能指着原始数据复核。
 *
 * 仍然存在的局限（写在 README 与本文件，不藏）：
 *   · 山谷具体地形未建模，云底是相对测站的一阶估计，几百米量级误差；
 *   · 先验是经验基准率，不是本地气候统计年鉴，要靠用户反馈校准；
 *   · 高空变量来自数值模式同化场，不是本地探空实测。
 */
import {
  dewSpread,
  lclFromDewPoint,
  inversionProfile,
  inversionIndex,
  clamp01,
  clamp,
  sigmoid,
  logit
} from './atmos.js';
import { sunTimes, sunriseAzimuth, facingSlopeLabel } from './sun.js';
import { PRIORS } from '../data/priors.js';

/**
 * 月度基准率（先验）
 * 云海需要"前期降水供湿 + 晴夜辐射降温 + 静风"，华南只在干季成立；
 * 夏季湿热但对流旺盛、逆温弱，云海反而少。
 */
// 先验来自可重估的数据模块：默认=内置经验值；回测样本足够后由 scripts/forecast/prior.mjs 覆盖
const PRIOR_CLOUDSEA = PRIORS.cloudsea;
const PRIOR_SUNRISE = PRIORS.sunrise;
const PRIOR_STARS = PRIORS.stars;

export const MODES = {
  cloudsea: {
    key: 'cloudsea',
    name: '云海',
    icon: 'cloud',
    desc: '在云上等太阳',
    prior: PRIOR_CLOUDSEA,
    windowLabel: '日出前后 40 分钟'
  },
  sunrise: {
    key: 'sunrise',
    name: '日出',
    icon: 'sunrise',
    desc: '为了一抹晨光',
    prior: PRIOR_SUNRISE,
    windowLabel: '日出前 30 分钟 — 日出后 20 分钟'
  },
  stars: {
    key: 'stars',
    name: '星空',
    icon: 'star',
    desc: '银河与星轨',
    prior: PRIOR_STARS,
    windowLabel: '天黑后 — 月出前'
  }
};

/* ---------------- 回测校准层 ---------------- */

/**
 * 概率校准：p_calibrated = sigmoid(a * logit(p) + b)，a ≥ 0 保持排序（不破坏区分度）。
 *
 * 拟合来源：data/verified，2026-11-02 ~ 11-28，共 3,197 条 ERA5 再分析对账
 * （星空为夜间口径 RULE_VERSION 2）；由 scripts/forecast/calibrate.mjs 拟合，
 * 结果见 data/calibration.json。
 *
 *   · cloudsea: a=0.35, b=-2.35 —— AUC 0.766；Brier 0.062→0.038
 *     （与恒定基准 0.039 基本打平：校准只保住排序，未超越"无脑猜平均命中率"）
 *   · sunrise : a=1.85, b=-0.15 —— AUC 0.631；Brier 0.185→0.177（恒定 0.187）
 *   · stars   : a=1.25, b=-0.60 —— AUC 0.633；Brier 0.123→0.113（恒定 0.120）
 *
 * 口径：上述拟合只使用 **v2.4.1 及以上** 的样本（2.4.0 的云层几何有结构性 bug，
 * 见 calibrate.mjs 的 MIN_MODEL_VERSION），共 3,041 条。
 *
 * 重要口径：所有历史样本记录的都是**未校准的原始概率**。校准机制自 v2.6.9 起才
 * 真正作用于线上输出，因此从现在起新记录会带 probabilityRaw，重估时必须用它，
 * 否则会拿"已校准的概率"再校准一次（双重校准）。见 calibrate.mjs 的 baseProb()。
 *
 * 局限：样本只覆盖 2026-11 单月；样本继续增多（尤其跨季后）应重跑 calibrate.mjs 并更新此表。
 */
export const MODE_CALIBRATION = {
  // 原 b=-2.30，按 2.4.1+ 的 782 条样本重估为 -2.35（a 不变）
  cloudsea: { a: 0.35, b: -2.35 },
  // 原 (1.00, -0.35)：剔除 2.4.0 结构性 bug 的样本后重估为 (1.85, -0.15)
  sunrise: { a: 1.85, b: -0.15 },
  // 由 458 条样本拟合的 (0.25, -1.5) 重估为 1489 条样本的 (1.25, -0.6)：
  // 旧参数把星空的区分度压掉了约 5 倍（AUC 0.599 → 0.633）。
  stars: { a: 1.25, b: -0.6 }
};

function calibrateProbability(mode, p) {
  const c = MODE_CALIBRATION[mode];
  if (!c) return p;
  const cal = c.a === 0 ? sigmoid(c.b) : sigmoid(c.a * logit(p) + c.b);
  return clamp(cal, 0.02, 0.96);
}

/* ---------------- 云层几何 ---------------- */

/**
 * 由真实层结数据推算云层位置
 *
 * 云底 = 参考海拔 + LCL，LCL 用 API 直接给出的露点算：
 *   露点越接近气温，空气越接近饱和，云底越低。
 *   参考海拔取 **谷底海拔与天气格点海拔中较低者**——云海是谷地抬升形成的，
 *   云底要从谷底起算，不能从"接近山顶的格点"起算（v2.4.1 修正，见 cloudGeometry）。
 * 云顶 = 云底 + 厚度，厚度由低云量与 850 hPa 湿度共同决定：
 *   低云量高说明云是成片的层状云，850 湿度高说明水汽供给充足，
 *   两者都指向更厚、更像"海"的云层。
 *
 * 注意 cloudLow 是低云覆盖率，它回答"有没有云"；
 * LCL 回答"云在哪"。云海需要两个条件同时成立：有云，且云在你脚下。
 */
export function cloudGeometry(day, opts = {}) {
  const s = day.soundings || {};
  const stationRaw = Number(s.stationElevation);
  // 0 是合法海拔（如梅沙尖近海格点），不能写成 `|| 25` 把海平面当成 25 m
  const station = Number.isFinite(stationRaw) ? stationRaw : 25;

  /*
   * 参考面：云海是**谷地抬升**形成的，云底应当从谷底起算，
   * 而不是从"接近山顶的天气格点海拔"起算。
   *
   * 旧模型（≤ v2.4.0）直接用格点海拔：梧桐山的格点被网格抬到 798 m，
   * 山顶才 943 m，扣掉最薄一层云（160 m）后余量恒为 -15 m，
   * "云顶低于山顶"这条判据在任何天气下都不可能成立（见 data/ledger.md 体检表）。
   * 修法：传入山的谷底海拔，与格点海拔取较小值作为云底起算面。
   */
  const valley = Number(opts.valleyElevation);
  const hasValley = Number.isFinite(valley);
  const reference = hasValley ? Math.min(station, valley) : station;

  const t2m = Number.isFinite(Number(s.t2m))
    ? Number(s.t2m)
    : Number(day.min ?? day.tempNight ?? 18);
  const td = Number.isFinite(Number(s.td2m))
    ? Number(s.td2m)
    : t2m - dewSpread(t2m, Number(day.humidity ?? 70));

  const lcl = lclFromDewPoint(t2m, td);
  const base = reference + (lcl ?? 0);
  const spread = Math.max(0, t2m - td);

  const cloudLow = Number.isFinite(Number(s.cloudLow))
    ? Number(s.cloudLow)
    : Number(day.cloud ?? 50);
  const rh850 = Number.isFinite(Number(s.rh850)) ? Number(s.rh850) : 70;

  const thickness = 160 + 780 * (0.6 * clamp01(cloudLow / 100) + 0.4 * clamp01((rh850 - 50) / 50));
  const top = base + thickness;

  return {
    nightTemp: t2m,
    dewPoint: td,
    spread,
    lcl,
    base,
    thickness,
    top,
    cloudLow,
    rh850,
    /** 云底起算面：min(格点海拔, 谷底海拔) */
    referenceElevation: reference,
    gridElevation: station,
    valleyElevation: hasValley ? valley : null,
    /**
     * 低云覆盖率 > 25% 才算"成片低云"。
     * 12% 的散云不叫云海——天空通透，云块零散，看不到"海"。
     */
    hasLayer: cloudLow > 25,
    /** 有低云且云底在 3000 m 以下，才可能是肉眼可见的云海 */
    believable: cloudLow > 25 && base < 3200
  };
}

/* ---------------- 单日评估 ---------------- */

const num = (v, d = NaN) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

/**
 * @param {object} day 日预报（含 soundings 真实层结）
 * @param {string} mode cloudsea | sunrise | stars
 * @param {object} ctx { mountain, source, dayIndex, moonIllum, calibration, cloudseaProb }
 */
export function assessDay(day, mode = 'cloudsea', ctx = {}) {
  const M = MODES[mode] || MODES.cloudsea;
  const mountain = ctx.mountain || { elevation: 600, name: '山顶', lat: 22.58, lon: 114.2 };
  const elevation = Number(mountain.elevation) || 600;

  const s = day.soundings || {};
  const geo = cloudGeometry(day, { valleyElevation: mountain.valleyElevation });

  const cloud = num(day.cloud, 50);
  const cloudLow = geo.cloudLow;
  const cloudMid = num(s.cloudMid, cloud);
  const precip = num(day.precip, 0);
  const pop = num(day.pop, 0);
  const vis = num(day.vis, 12);
  const wind = num(day.windScale, 3);
  const ws850 = num(s.ws850, NaN);

  // 真实层结：拿不到高空数据时才退回代理估算，并在 factor 里说明
  const inv = inversionProfile({
    t2m: s.t2m,
    z2m: s.stationElevation,
    t925: s.t925,
    z925: s.z925,
    t850: s.t850,
    z850: s.z850
  });

  const hasSounding = inv.available;

  const factors = [];
  const add = (key, label, value, delta, detail) => {
    if (!Number.isFinite(delta) || Math.abs(delta) < 0.06) return;
    factors.push({ key, label, value, delta, detail, tone: delta > 0 ? 'pro' : 'con' });
  };

  const cloudseaProb = ctx.cloudseaProb;

  if (mode === 'cloudsea') {
    // 云层相对山顶的位置——决定性判据
    const margin = elevation - geo.top;
    const above = clamp01(margin / 200); // 高出云顶越多越好
    const inCloud = clamp01((geo.top - elevation) / 350); // 云顶压过山顶 = 在雾里

    add(
      'cloudbase',
      '云层位置',
      geo.hasLayer ? `云顶约 ${Math.round(geo.top)} m` : '无低云',
      // 没有低云时，"云顶在山顶以下"是个假命题：压根没有云层，
      // 不能因为算出来的理论云顶低就加分。
      geo.hasLayer ? 2.4 * above - 2.2 * inCloud : -1.3,
      !geo.hasLayer
        ? `低云 ${Math.round(cloudLow)}%，天空没有成片低云；露点 ${geo.dewPoint.toFixed(1)} ℃ 算出的云底 ${Math.round(geo.base)} m 只是理论值`
        : margin >= 0
          ? `云底 ${Math.round(geo.base)} m、云顶约 ${Math.round(geo.top)} m，山顶在你脚下 ${Math.round(margin)} m`
          : `云顶高出山顶约 ${Math.round(-margin)} m，很可能身在雾中`
    );

    add(
      'cloudlow',
      '低云覆盖',
      `${Math.round(cloudLow)}%`,
      1.6 * (clamp01((cloudLow - 30) / 45) - 0.28),
      cloudLow < 20
        ? '低云太少且零散，天空通透，形不成"海"'
        : cloudLow < 45
          ? '低云零散，能否连片完全看运气'
          : cloudLow > 70
            ? '低云成片覆盖，具备成海的基本条件'
            : '低云达到成片量级'
    );

    add(
      'inversion',
      hasSounding ? '逆温（实算）' : '逆温（估算）',
      hasSounding
        ? `${inv.label}`
        : `${Math.round(inversionIndex({ dtr: Math.max(0, num(day.max, 0) - num(day.min, 0)), cloudNight: num(s.nightCloud, cloud), windScale: wind }) * 100)}%`,
      hasSounding
        ? 2.0 * (inv.index - 0.35)
        : 0.9 *
            (inversionIndex({
              dtr: Math.max(0, num(day.max, 0) - num(day.min, 0)),
              cloudNight: num(s.nightCloud, cloud),
              windScale: wind
            }) -
              0.35),
      hasSounding ? inv.note : '缺少高空层结数据，用夜间温差与风力的代理指标估计'
    );

    if (Number.isFinite(num(s.rh850))) {
      add(
        'moisture850',
        '850 hPa 水汽',
        `${Math.round(s.rh850)}%`,
        1.1 * clamp01((s.rh850 - 62) / 28),
        s.rh850 > 85
          ? '约 1500 m 高度接近饱和，云层有充足水汽供给'
          : s.rh850 < 55
            ? '中低层偏干，云层难以维持'
            : '水汽条件中等'
      );
    }

    add(
      'wind',
      '风力',
      `${Math.round(wind)} 级${Number.isFinite(ws850) ? ` · 850hPa ${ws850.toFixed(0)} m/s` : ''}`,
      -0.35 * Math.max(0, wind - 3) -
        (Number.isFinite(ws850) ? 0.3 * clamp01((ws850 - 8) / 10) : 0),
      wind >= 4
        ? '地面风偏大，逆温层容易被搅散'
        : Number.isFinite(ws850) && ws850 > 12
          ? '高空风速大，层状云会被撕开'
          : '风力温和，有利于层结稳定'
    );

    add(
      'precip',
      '降水',
      `${precip} mm`,
      -1.5 * clamp01(precip / 8) - 0.6 * clamp01((pop - 55) / 45),
      precip > 0 ? '当天有降水，云层结构不稳定' : '无明显降水'
    );

    add(
      'elevation',
      '海拔',
      `${elevation} m`,
      0.5 * clamp01((elevation - 400) / 800),
      elevation >= 850 ? '海拔够高，更容易穿出云层' : '海拔偏低，云顶经常与山顶齐平'
    );

    add(
      'vis',
      '能见度',
      `${vis} km`,
      0.25 * clamp01((vis - 8) / 15) - 0.3 * clamp01((6 - vis) / 6),
      vis < 5 ? '能见度低，可能是就地起雾而非云海' : '能见度正常'
    );
  }

  if (mode === 'sunrise') {
    const inCloud = clamp01((geo.top - elevation) / 300);
    const lowBlock = clamp01((cloudLow - 55) / 45); // 低云挡东方地平线
    // 出霞靠中高云：没有云只剩一个白点，云太厚则整片挡死
    const niceCloud = 1 - clamp01(Math.abs(cloudMid - 40) / 42);

    add(
      'cloudmid',
      '中云量',
      `${Math.round(cloudMid)}%`,
      0.85 * niceCloud - 1.1 * clamp01((cloudMid - 70) / 30) - 0.2,
      cloudMid > 85
        ? '中云过厚，太阳大概率被挡'
        : cloudMid < 12
          ? '天空太干净，缺少出霞的层次'
          : '中云量适中，霞光层次好'
    );
    add(
      'cloudlow',
      '低云遮挡',
      `${Math.round(cloudLow)}%`,
      -1.3 * lowBlock,
      cloudLow > 70 ? '低云压住东方地平线，日出可能被挡在云下' : '低云不构成遮挡'
    );
    add(
      'cloudtop',
      '是否在云上',
      `${Math.round(geo.top)} m`,
      -1.1 * inCloud,
      inCloud > 0.5 ? '云顶高过山顶，可能在雾里等天亮' : '山顶在云层之上，视野通透'
    );
    add(
      'precip',
      '降水',
      `${precip} mm / ${Math.round(pop)}%`,
      -1.5 * clamp01(precip / 6) - 0.7 * clamp01((pop - 40) / 60),
      precip > 0 ? '有降水，日出段可能被雨云遮挡' : '无降水干扰'
    );
    add(
      'vis',
      '能见度',
      `${vis} km`,
      0.6 * clamp01((vis - 8) / 15) - 0.4 * clamp01((7 - vis) / 7),
      vis < 6 ? '能见度差，远景发灰' : '能见度可支撑远景'
    );
    add(
      'wind',
      '风力',
      `${Math.round(wind)} 级`,
      -0.4 * clamp01((wind - 4) / 4),
      wind >= 6 ? '山顶风大，注意保暖与站稳' : '风力可接受'
    );

    if (hasSounding) {
      add('inversion', '逆温（实算）', inv.label, 0.5 * (inv.index - 0.4), inv.note);
    }

    // 云海之上的日出是加分项：光线在云面上扩散，观感完全不同
    if (Number.isFinite(cloudseaProb) && cloudseaProb >= GRADE_THRESHOLDS.cloudsea.good) {
      add('seabonus', '云海叠加', `${cloudseaProb}%`, 0.7, '云海概率较高，日出会打在云面上');
    }
  }

  if (mode === 'stars') {
    /*
     * 星空必须用**目标当晚**窗口（D 20:00 → D+1 06:00），不能拿清晨事件的前夜窗口冒充，
     * 也不能在单个日历日里拼 00–06 与 20–24（会混入前一夜的凌晨）。
     * v2.6.11 起模型输入与 ERA5 对账都改用同一连续窗口（RULE_VERSION 3）。
     */
    const nightCloud = num(s.starNightCloud, s.nightCloud, cloud);
    const nightLow = num(s.starNightCloudLow, s.nightCloudLow, cloudLow);
    const nightHigh = num(s.starNightCloudHigh, s.cloudHigh, cloud);
    const nightRh = num(s.starNightRh, s.rh850, geo.rh850);
    const nightVis = num(s.starNightVis, vis);
    // 高云薄但会糊掉银河，低云则直接挡死，权重分开
    const highBlock = clamp01((nightHigh - 25) / 50);
    add(
      'cloud',
      '夜间总云量',
      `${nightCloud}%`,
      -1.7 * clamp01((nightCloud - 10) / 55) - 0.5 * highBlock,
      nightCloud > 60 ? '夜间云量偏多，银河基本看不到' : '夜间天空较为通透'
    );
    add(
      'cloudlow',
      '夜间低云雾',
      `${Math.round(nightLow)}%`,
      -0.9 * clamp01((nightLow - 20) / 40),
      nightLow > 60 ? '低云或雾压顶，星点被完全遮挡' : '低层无遮挡'
    );
    add(
      'precip',
      '降水',
      `${precip} mm`,
      -1.6 * clamp01(precip / 5) - 0.5 * clamp01((pop - 30) / 70),
      precip > 0 ? '有降水，不适合观星' : '无降水'
    );
    add(
      'humidity',
      '夜间水汽',
      `${Math.round(nightRh)}%`,
      -0.9 * clamp01((nightRh - 65) / 30),
      nightRh > 85 ? '夜间水汽重，星光被散射变暗' : '空气干爽，星点清晰'
    );
    const moon = clamp01(ctx.moonIllum ?? 0);
    add(
      'moon',
      '月光干扰',
      `${Math.round(moon * 100)}%`,
      -0.6 * moon,
      moon > 0.6 ? '接近满月，暗弱天体被压制' : '月光干扰小'
    );
    add(
      'vis',
      '能见度',
      `${nightVis} km`,
      0.5 * clamp01((nightVis - 12) / 16),
      nightVis < 10 ? '能见度一般，地平附近星点稀少' : '通透度好'
    );
    add(
      'wind',
      '夜间风力',
      `${Math.round(wind)} 级`,
      -0.3 * clamp01((wind - 3) / 4),
      wind >= 5 ? '风大，长曝光会抖' : '风力平稳'
    );
  }

  const delta = factors.reduce((sum, f) => sum + f.delta, 0);
  const month = (day.dateObj instanceof Date ? day.dateObj : new Date()).getMonth();
  const prior = M.prior[month] ?? 0.15;
  const calibOffset = Number(ctx.calibration?.offset) || 0;

  // 原始概率：先验 + 证据，未经回测校准。落盘时一并记录（`probabilityRaw`），
  // 因为校准必须始终作用在原始概率上，否则重估会变成双重校准。
  const rawProbability = clamp(sigmoid(logit(prior) + delta), 0.02, 0.96);
  // 用回测拟合的保序校准把原始概率映射到更可信的刻度（见 MODE_CALIBRATION）
  // 本地反馈校准的 offset 必须作用在**校准后**的概率上：
  // feedback 里存的 predicted 是界面显示的校准后概率，估计与施加的空间必须一致，
  // 否则等于拿校准后的偏差去校正校准前的量，两种偏差会互相污染。
  let probability = clamp(calibrateProbability(mode, rawProbability), 0.02, 0.96);
  if (calibOffset) {
    probability = clamp(sigmoid(logit(probability) + calibOffset), 0.02, 0.96);
  }
  const prob = Math.round(probability * 100);

  const sorted = [...factors].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return {
    probability: prob,
    /** 未校准的原始概率（0–100）。校准重估必须用它作输入。 */
    probabilityRaw: Math.round(rawProbability * 100),
    baseRate: Math.round(prior * 100),
    grade: gradeForMode(mode, prob),
    factors: sorted,
    pros: sorted.filter((f) => f.tone === 'pro').slice(0, 3),
    cons: sorted.filter((f) => f.tone === 'con').slice(0, 3),
    confidence: confidenceOf({ ...ctx, hasSounding }),
    calibration: ctx.calibration || { offset: 0, n: 0 },
    geometry: geo,
    inversion: inv,
    sounding: s,
    verdict: verdictForMode(mode, prob),
    mode
  };
}

/* ---------------- 分级与措辞 ---------------- */

/**
 * 绝对措辞：只回答「这次到底有多大机会」，四档固定为 72/55/38/22。
 * 这是措辞的唯一真源，verdictForMode 转发它。
 *
 * 注意：这里**不**再提供绝对阈值分级。v2.6.10 起分级改为各模式校准后
 * 分布的分位数（见 GRADE_THRESHOLDS / gradeForMode），因为云海的绝对概率
 * 长期被压在 3–6%，用固定 72/55/38/22 去分级会让云海永远拿不到「值得去」。
 * 需要绝对阈值分级时，请用 gradeForMode（分位数）而非历史绝对阈值。
 */
export function verdictOf(prob) {
  if (prob >= 72) return '大概率能看到';
  if (prob >= 55) return '有一半以上把握';
  if (prob >= 38) return '要看运气';
  if (prob >= 22) return '机会不大';
  return '不值得专程跑一趟';
}

/* ---------------- 分级：相对排名，跨模式可比 ---------------- */

/**
 * 分级的**口径**与措辞是两件事，v2.6.10 起分开处理：
 *
 * · 分级（label / tone）= **相对排名**：该模式校准后概率分布的分位数。
 *   阈值由 scripts/forecast/calibrate.mjs 从实测分布直接算出（data/calibration.json
 *   的 gradeQuantiles），含义统一为「排在本模式历史的前百分之几」。
 *   「值得去」= 前 15%，「可以赌」= 前 30%，「看运气」= 前 55%，「别抱期待」= 前 75%。
 *
 * 为什么不再用「按模式缩放绝对阈值」：那套做法让同一个词在不同模式下含义不同——
 * 云海 30% 叫「值得去」，日出 72% 才叫「值得去」；云海的「值得去」甚至低于日出的
 * 「别抱期待」（22%），跨模式完全不可比。
 *
 * 为什么现在可以这么做：第 5 条硬伤的根源是校准后各模式概率区间差别巨大
 * （云海上限约 23%、日出约 98%），绝对阈值必然打架。既然概率本身不可跨模式比大小，
 * 就**按排名分级**并把绝对概率如实写进 verdict（见 verdictForMode），
 * 让「相对最好的一次」和「绝对机会不大」两句同时成立，而不是互相遮掩。
 *
 * 阈值集中在此，便于以后调参；重跑 calibrate.mjs 后需手工同步（与 MODE_CALIBRATION 同）。
 */
export const GRADE_QUANTILES = { great: 0.85, good: 0.7, fair: 0.45, poor: 0.25 };

export const GRADE_THRESHOLDS = {
  // 校准后分布：p85=6, p70=5, p45=4, p25=3（n=782，云海概率被压得极扁，
  // 这是「校准只保住排序、未超越基准率」的直接后果，不是笔误）
  cloudsea: { great: 6, good: 5, fair: 4, poor: 3 },
  // p85=41, p70=24, p45=15, p25=7（n=782）
  sunrise: { great: 41, good: 24, fair: 15, poor: 7 },
  // p85=29, p70=16, p45=4, p25=3（n=1477，a=1.25 重估后分布不再被压扁）
  stars: { great: 29, good: 16, fair: 4, poor: 3 }
};

export function gradeForMode(mode, prob) {
  const t = GRADE_THRESHOLDS[mode] || GRADE_THRESHOLDS.sunrise;
  if (prob >= t.great) return { label: '值得去', tone: 'great' };
  if (prob >= t.good) return { label: '可以赌', tone: 'good' };
  if (prob >= t.fair) return { label: '看运气', tone: 'fair' };
  if (prob >= t.poor) return { label: '别抱期待', tone: 'poor' };
  return { label: '建议改期', tone: 'bad' };
}

/**
 * 绝对措辞：直接回答「这次到底有多大机会」，四档固定为 72/55/38/22。
 *
 * 与分级**故意解耦**：分级说「相对本模式算好的」，措辞说「绝对概率多少」。
 * 云海最好的日子也只有约 20% 概率，此时屏幕会同时出现「值得去」与「机会不大」——
 * 两句都是真的：前者是相对排名（它已是本模式前 15%），后者是绝对机会。
 * 反过来，若让措辞跟着分级走，就会在 20% 时宣称「大概率能看到」，那是编造。
 */
export function verdictForMode(_mode, prob) {
  return verdictOf(prob);
}

/**
 * 绝对概率对应的配色档（与 verdictOf 同一套阈值）。
 *
 * 分级（gradeForMode）是**相对排名**，只用于「七天里哪一天更好」的高亮；
 * 主视觉上的大数字旁边一律用绝对语气 + 绝对配色，否则会出现
 * 「6% · 值得去」和「6% · 不值得专程跑一趟」同屏打架。
 */
export function toneFromProbability(prob) {
  const p = Number(prob) || 0;
  if (p >= 72) return 'great';
  if (p >= 55) return 'good';
  if (p >= 38) return 'fair';
  if (p >= 22) return 'poor';
  return 'bad';
}

/**
 * 置信度：预报时效越远越不确定；缺高空层结时再降一档
 */
export function confidenceOf(ctx = {}) {
  const lag = Number(ctx.dayIndex) || 0;
  let score = 0.82 - lag * 0.07;
  if (ctx.hasSounding === false) score -= 0.14; // 没有 850 hPa 数据，逆温只能估
  const n = Number(ctx.calibration?.n) || 0;
  score += Math.min(0.1, n * 0.012);
  score = clamp(score, 0.15, 0.95);

  const label = score >= 0.72 ? '高' : score >= 0.5 ? '中' : '低';
  const hint =
    ctx.hasSounding === false
      ? '缺少高空层结数据，逆温为估算值'
      : lag >= 4
        ? '预报时效较远，临出发前一天请再看一次'
        : n < 3
          ? '本地样本不足，尚未校准'
          : '已结合你的历史反馈校正';

  return { score: Math.round(score * 100), label, hint };
}

/* ---------------- 多日排序 ---------------- */

export function rankDays(daily = [], mode = 'cloudsea', ctx = {}) {
  if (!daily.length) return { all: [], ranked: [], best: null };

  const seaProbs = daily.map(
    (d, i) => assessDay(d, 'cloudsea', { ...ctx, dayIndex: i, cloudseaProb: undefined }).probability
  );

  const all = daily.map((day, i) =>
    Object.assign(
      assessDay(day, mode, {
        ...ctx,
        dayIndex: i,
        cloudseaProb: mode === 'cloudsea' ? seaProbs[i] : seaProbs[i]
      }),
      { day, index: i }
    )
  );

  const ranked = [...all].sort((a, b) => b.probability - a.probability);
  return { all, ranked, best: ranked[0] || null };
}

/* ---------------- 人话建议 ---------------- */

const fmtHM = (d) =>
  d
    ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    : '--:--';

const dateLabel = (day) => {
  const d = day.dateObj instanceof Date ? day.dateObj : new Date(day.date);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
};

/** 相对日期标签：今天 / 明天 / 后天 / 周几 */
export function relativeDay(index, day) {
  if (index === 0) return '今天';
  if (index === 1) return '明天';
  if (index === 2) return '后天';
  const d = day?.dateObj instanceof Date ? day.dateObj : new Date(day?.date || Date.now());
  return (
    ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || dateLabel(day || {})
  );
}

/**
 * 某一天的"追光窗口"是否已经过去。
 * · 未来日（index > 0）永不过期；
 * · 云海 / 日出：以当日日出 + 30 分钟为界；
 * · 星空：按"今晚"算，白天也不算过期（当晚还来得及）。
 * 用于：选"最佳窗口"时跳过已过去的今天，避免把抓不到的机会当成希望。
 */
export function isWindowPast(day, index, mode = 'cloudsea', mountain = {}, now = Date.now()) {
  if (index > 0) return false;
  if (mode === 'stars') return false;
  const d = day?.dateObj instanceof Date ? day.dateObj : new Date(day?.date || now);
  const sun = sunTimes(d, mountain.lat ?? 22.58, mountain.lon ?? 114.2);
  if (!sun.sunrise) return false;
  return now > sun.sunrise.getTime() + 30 * 60000;
}

/** 山顶温度估算：干绝热递减率取 0.6 ℃/100 m */
export function summitTemp(day, elevation) {
  const base = (Number(day.max) + Number(day.min)) / 2;
  if (!Number.isFinite(base)) return null;
  const stationBase = 30;
  return Math.round(base - ((elevation - stationBase) / 100) * 0.6);
}

/**
 * 生成一句可以直接照着执行的建议
 * 刻意包含：具体日期 + 具体时间 + 具体坡向 + 概率 + 体感准备
 */
export function advice(best, mode = 'cloudsea', mountain = {}) {
  if (!best) return '暂无预报数据。';

  const d = best.day;
  const dateObj = d.dateObj instanceof Date ? d.dateObj : new Date(d.date);
  const lat = mountain.lat ?? 22.58;
  const lon = mountain.lon ?? 114.2;
  const sun = sunTimes(dateObj, lat, lon);
  const az = sunriseAzimuth(dateObj, lat);
  const slope = facingSlopeLabel(az);
  const place = mountain.name || '山顶';
  const temp = summitTemp(d, mountain.elevation || 600);

  if (mode === 'stars') {
    const moon = Math.round((best.moonIllum ?? 0) * 100);
    return `${dateLabel(d)} 天黑后，${place}看到星空概率 ${best.probability}%（月光亮度 ${moon}%）。山顶气温约 ${temp} ℃，比市区低 4—6 ℃，记得带保暖层和头灯。`;
  }

  const time = fmtHM(sun.sunrise);
  const tone = best.grade?.tone;
  const p = Number(best.probability) || 0;
  /*
   * 行动建议必须看**绝对概率**，不能看分级。
   * 分级已改为相对排名：云海「值得去」可能只有 6%，若跟着 tone 走就会变成
   * 「6% 也值得为它早起」——分级说的是"本模式里算好的"，不是"值得付出代价"。
   * 这里另设一条更严的相对线：既要在本模式排进前 15%（tone=great），
   * 绝对概率也要过 30%，否则只给"顺手看一眼"。
   */
  const worthIt = p >= 30 || (tone === 'great' && p >= 22);
  const action = worthIt
    ? `值得为它早起。建议 ${fmtHM(new Date(sun.sunrise.getTime() - 90 * 60000))} 前从山脚出发`
    : p >= 22 || tone === 'good'
      ? `可以去，但留个 B 计划。${fmtHM(new Date(sun.sunrise.getTime() - 90 * 60000))} 前上山`
      : `如果本来就要上山，可以顺手看一眼；不建议专程跑`;

  return `${dateLabel(d)} ${time} 前后，${place}${slope}，看到${MODES[mode].name}概率 ${best.probability}%。${action}。山顶约 ${temp} ℃，带一件防风外套。`;
}

/** 光照窗口 */
export function lightWindow(sun, mode = 'sunrise') {
  if (!sun) return '--';
  const base = mode === 'sunrise' ? sun.sunrise : sun.sunset;
  if (!base) return '--';
  const start = new Date(base.getTime() - 30 * 60000);
  const end = new Date(base.getTime() + 20 * 60000);
  return `${fmtHM(start)} — ${fmtHM(end)}`;
}

/* ---------------- 没看到的时候 ---------------- */

/**
 * 补偿机制：竞品在这里沉默或道歉，这里给下一个窗口。
 * 这是整个产品情绪价值最高的一句话。
 */
export function compensation({ all = [], mode = 'cloudsea', todayProb }) {
  if (!all.length) return null;
  const today = Number.isFinite(todayProb) ? todayProb : all[0].probability;
  // "更好的窗口" = 至少达到本模式「可以赌」的相对线（前 30%），且比今天高 15 pt。
  // 两条都要满足：只满足相对线可能只是"矮子里拔将军"，只满足增量可能依然很差。
  const goodLine = GRADE_THRESHOLDS[mode]?.good ?? 55;
  const next = all.find((r, i) => i > 0 && r.probability >= Math.max(goodLine, today + 15));

  if (!next) {
    return {
      tone: 'consoling',
      text: `未来一周${MODES[mode].name}的机会都不好，最高只有 ${Math.max(...all.map((a) => a.probability))}%。这次别硬上，把体力留给下一次。`,
      target: null
    };
  }

  const gap = next.index;
  return {
    tone: 'hopeful',
    text: `今天不划算。${gap} 天后（${dateLabel(next.day)}）有 ${next.probability}% 的窗口，比今天高 ${next.probability - today} 个百分点。到那天我会提前提醒你。`,
    target: next
  };
}

export { dateLabel, fmtHM };
