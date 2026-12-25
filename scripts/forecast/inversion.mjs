/**
 * 台账 · 逆温交叉核验（数值模式归档）
 *
 * 为什么单独一个模块：
 *   1. ERA5 归档不提供 850 / 925 hPa 温度，逆温这一维无法用再分析真值回测，
 *      主判定链永远标 `degraded: ['inv']`——这是已知硬伤，不粉饰。
 *   2. 但 Open-Meteo 的**历史预报归档**（historical-forecast-api，ECMWF IFS 0.25°）
 *      是能取到 850 / 925 hPa 温度与位势高度的。它是**数值模式同化场、不是实测探空**，
 *      所以只能作「旁证 / 交叉核验」，绝不写进 ERA5 主判定链（否则污染 reanalysis basis）。
 *   3. 这里把取窗、平均、调用 inversionProfile 的逻辑做成纯函数，方便单测，
 *      也让 verify.mjs 保持只负责"取数 + 落盘"。
 */
import { inversionProfile } from '../../src/services/atmos.js';
import { sunTimes } from '../../src/services/sun.js';
import { parseLocal, nightWindowIndices } from '../../src/services/openmeteo.js';

const num = (v) => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const round = (v, d = 0) => {
  if (!Number.isFinite(Number(v))) return null;
  const p = 10 ** d;
  return Math.round(Number(v) * p) / p;
};

/**
 * 观测窗对应的逐时索引 + 当日日出日落。
 * · 云海 / 日出：日出前 90 分钟 ~ 日出后 30 分钟；
 * · 星空：目标当晚连续窗口 D 20:00 → D+1 06:00（与 openmeteo 的 starNight* 同源）。
 * 从 verify.mjs 抽出来，供窗口平均与逆温核验共用，避免两套窗口口径漂移。
 */
export function windowIndexes(times, dateStr, lat, lon, mode = 'cloudsea') {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dayObj = new Date(y, m - 1, d, 12);
  const sun = sunTimes(dayObj, lat, lon);

  const idx = [];
  if (mode === 'stars') {
    idx.push(...nightWindowIndices(times, dateStr, { before: false }));
  } else {
    if (!sun?.sunrise) return { idx, sun };
    const from = new Date(sun.sunrise.getTime() - 90 * 60000);
    const to = new Date(sun.sunrise.getTime() + 30 * 60000);
    times.forEach((t, i) => {
      if (t && t >= from && t <= to) idx.push(i);
    });
  }
  return { idx, sun };
}

/** 观测窗内某字段的逐时平均，缺测自动跳过 */
function avgField(hourly, idx, key) {
  const vals = idx.map((i) => num(hourly[key]?.[i])).filter((v) => v !== undefined);
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : undefined;
}

/**
 * 从数值模式归档的 hourly（含 850 / 925 hPa 温度与位势高度）算逆温旁证。
 *
 * @param {object} hourly  historical-forecast-api 的 hourly 对象
 * @param {string} dateStr YYYY-MM-DD
 * @param {number} lat
 * @param {number} lon
 * @param {string} mode    cloudsea / sunrise / stars
 * @param {{z2m?:number}} [opts] 地面参考海拔（缺省用 30 m）
 * @returns {null | {available:false, reason:string} | object}
 */
export function modelInversionTruth(hourly, dateStr, lat, lon, mode = 'cloudsea', opts = {}) {
  if (!hourly?.time?.length) return null;
  const times = hourly.time.map(parseLocal);
  const { idx } = windowIndexes(times, dateStr, lat, lon, mode);
  if (!idx.length) return null;

  const t925 = avgField(hourly, idx, 'temperature_925hPa');
  const z925 = avgField(hourly, idx, 'geopotential_height_925hPa');
  const t850 = avgField(hourly, idx, 'temperature_850hPa');
  const z850 = avgField(hourly, idx, 'geopotential_height_850hPa');
  if (t925 === undefined || z925 === undefined || t850 === undefined || z850 === undefined) {
    return { available: false, reason: '模式归档缺 850 / 925 hPa 温度或位势高度' };
  }

  const t2m = avgField(hourly, idx, 'temperature_2m');
  const z2m = Number.isFinite(opts.z2m) ? opts.z2m : 30;
  const prof = inversionProfile({ t2m, z2m, t925, z925, t850, z850 });

  return {
    available: true,
    source: 'ecmwf_ifs025_archive',
    t2m: round(t2m, 1),
    t925: round(t925, 1),
    z925: round(z925, 0),
    t850: round(t850, 1),
    z850: round(z850, 0),
    index: round(prof.index, 3),
    lapse: round(prof.lapse, 2),
    label: prof.label,
    absolute: prof.absolute,
    note: '数值模式同化场（ECMWF IFS 0.25°），非实测探空；仅作逆温交叉核验，不进 ERA5 主判定链'
  };
}
