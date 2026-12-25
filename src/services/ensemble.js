/**
 * 多模式集合对比。
 *
 * 单一模式的小数点后精度是假的。真正诚实的是「几个主流模式各算一遍，看它们分歧多大」：
 * 三家都说 20% → 心里有底；一家 30% 一家 4% 一家 12% → 不确定性很大，别当准数。
 *
 * 实现：对每个模式拉同一套逐时变量，用**和主模型完全相同的物理判据**（assessDay）
 * 各算一遍概率。所以差异只来自模式本身，不来自算法不同。
 */
import { parseLocal, nightWindowIndices, beaufort, ymd } from './openmeteo.js';
import { assessDay } from './chase.js';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const TIMEOUT = 15000;
const TIMEZONE = 'Asia/Shanghai';

export const ENSEMBLE_MODELS = [
  { id: 'ecmwf_ifs025', name: 'ECMWF', region: '欧洲中期预报' },
  { id: 'gfs_seamless', name: 'GFS', region: '美国全球预报' },
  { id: 'cma_grapes_global', name: 'CMA', region: '中国气象局 GRAPES' }
];

const HOURLY = [
  'temperature_2m',
  'relative_humidity_2m',
  'dew_point_2m',
  'precipitation',
  'precipitation_probability',
  'cloud_cover',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'wind_speed_10m',
  'temperature_925hPa',
  'relative_humidity_925hPa',
  'geopotential_height_925hPa',
  'temperature_850hPa',
  'relative_humidity_850hPa',
  'geopotential_height_850hPa',
  'wind_speed_850hPa'
];

const DAILY = [
  'sunrise',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'precipitation_probability_max',
  'wind_speed_10m_max',
  'weather_code'
];

async function getJson(params) {
  const u = new URL(FORECAST_URL);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const res = await fetch(u.toString(), {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`模式接口返回 ${res.status}`);
    const data = await res.json();
    if (data?.error) throw new Error(data.reason || '模式接口错误');
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const avg = (values) => {
  const nums = values.filter((v) => Number.isFinite(v));
  if (!nums.length) return NaN;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
};

const num = (v) => (Number.isFinite(v) ? Number(v) : NaN);
const round = (v, d = 0) => (Number.isFinite(v) ? Number(Number(v).toFixed(d)) : NaN);

/**
 * 把一个模式的原始 forecast 解析成和主模型同构的 daily[]（含 soundings）。
 * 只保留计算概率所必需的量，比 fetchOpenMeteo 轻。
 */
export function buildEnsembleDays(forecast) {
  if (!forecast?.hourly || !forecast?.daily) return [];
  const h = forecast.hourly;
  const d = forecast.daily;
  const times = (h.time || []).map(parseLocal);
  const idx = (key) => (h[key] || []).map(num);
  const series = {
    temp: idx('temperature_2m'),
    rh: idx('relative_humidity_2m'),
    dew: idx('dew_point_2m'),
    precip: idx('precipitation'),
    pop: idx('precipitation_probability'),
    cloud: idx('cloud_cover'),
    cloudLow: idx('cloud_cover_low'),
    cloudMid: idx('cloud_cover_mid'),
    cloudHigh: idx('cloud_cover_high'),
    wind: idx('wind_speed_10m'),
    t925: idx('temperature_925hPa'),
    rh925: idx('relative_humidity_925hPa'),
    z925: idx('geopotential_height_925hPa'),
    t850: idx('temperature_850hPa'),
    rh850: idx('relative_humidity_850hPa'),
    z850: idx('geopotential_height_850hPa'),
    ws850: idx('wind_speed_850hPa')
  };
  const at = (arr, i) => (Number.isFinite(arr?.[i]) ? arr[i] : NaN);
  const pick = (arr, list) => list.map((i) => at(arr, i));
  const stationElevation = round(Number(forecast.elevation));

  const dates = (d.time || []).map((s) => String(s).slice(0, 10));
  return dates.map((dateStr, di) => {
    const sunrise = parseLocal(d.sunrise?.[di]);
    const dayIdx = [];
    times.forEach((t, i) => {
      if (t && ymd(t) === dateStr) dayIdx.push(i);
    });
    const windowIdx = sunrise
      ? dayIdx.filter((i) => {
          const t = times[i];
          return (
            t >= new Date(sunrise.getTime() - 90 * 60000) &&
            t <= new Date(sunrise.getTime() + 30 * 60000)
          );
        })
      : dayIdx.slice(4, 8);
    const obsIdx = windowIdx.length ? windowIdx : dayIdx.slice(4, 8);
    const nightIdx = nightWindowIndices(times, dateStr, { before: true });
    const starNightIdx = nightWindowIndices(times, dateStr, { before: false });
    const starAvg = (arr, digits = 0) => {
      const v = round(avg(pick(arr, starNightIdx)), digits);
      return Number.isFinite(v) ? v : round(avg(pick(arr, nightIdx)), digits);
    };

    const soundings = {
      t2m: round(avg(pick(series.temp, obsIdx)), 1),
      td2m: round(avg(pick(series.dew, obsIdx)), 1),
      rh2m: round(avg(pick(series.rh, obsIdx))),
      cloudLow: round(avg(pick(series.cloudLow, obsIdx))),
      cloudMid: round(avg(pick(series.cloudMid, obsIdx))),
      cloudHigh: round(avg(pick(series.cloudHigh, obsIdx))),
      ws10: round(avg(pick(series.wind, obsIdx)), 1),
      z925: round(avg(pick(series.z925, obsIdx))),
      t925: round(avg(pick(series.t925, obsIdx)), 1),
      rh925: round(avg(pick(series.rh925, obsIdx))),
      z850: round(avg(pick(series.z850, obsIdx))),
      t850: round(avg(pick(series.t850, obsIdx)), 1),
      rh850: round(avg(pick(series.rh850, obsIdx))),
      ws850: round(avg(pick(series.ws850, obsIdx)), 1),
      nightCloud: round(avg(pick(series.cloud, nightIdx))),
      nightCloudLow: round(avg(pick(series.cloudLow, nightIdx))),
      starNightCloud: starAvg(series.cloud, 0),
      starNightCloudLow: starAvg(series.cloudLow, 0),
      starNightCloudHigh: starAvg(series.cloudHigh, 0),
      starNightRh: starAvg(series.rh, 0),
      starNightWind: starAvg(series.wind, 1),
      stationElevation
    };

    const dayTemps = pick(series.temp, dayIdx).filter(Number.isFinite);
    const maxRaw = Number(d.temperature_2m_max?.[di]);
    const minRaw = Number(d.temperature_2m_min?.[di]);
    const popRaw = Number(d.precipitation_probability_max?.[di]);
    return {
      date: dateStr,
      dateObj: new Date(`${dateStr}T12:00:00`),
      max: Number.isFinite(maxRaw) ? round(maxRaw) : dayTemps.length ? round(Math.max(...dayTemps)) : null,
      min: Number.isFinite(minRaw) ? round(minRaw) : dayTemps.length ? round(Math.min(...dayTemps)) : null,
      pop: Number.isFinite(popRaw) ? round(popRaw) : round(avg(pick(series.pop, dayIdx))),
      precip: String(round(d.precipitation_sum?.[di], 1)),
      cloud: round(avg(pick(series.cloud, obsIdx))),
      vis: 12,
      windScale: beaufort(d.wind_speed_10m_max?.[di]),
      codeDay: d.weather_code?.[di] ?? 104,
      soundings
    };
  });
}

/**
 * 拉取并计算三家模式在 7 天里的概率。
 * @param {{lat:number, lon:number, mode:string, mountain:object}} p
 * @returns {Promise<{dates:string[], models:Array<{id,name,region,probs:(number|null)[]}>}>}
 */
export async function fetchEnsemble({ lat, lon, mode, mountain }) {
  const base = {
    latitude: Number(lat).toFixed(4),
    longitude: Number(lon).toFixed(4),
    hourly: HOURLY.join(','),
    daily: DAILY.join(','),
    timezone: TIMEZONE,
    forecast_days: 7,
    wind_speed_unit: 'ms',
    precipitation_unit: 'mm',
    cell_selection: 'land'
  };

  const results = await Promise.allSettled(
    ENSEMBLE_MODELS.map(async (m) => {
      const data = await getJson({ ...base, models: m.id });
      const days = buildEnsembleDays(data);
      const probs = days.map((day) => {
        try {
          return assessDay(day, mode, { mountain, source: 'ensemble' }).probability;
        } catch {
          return null;
        }
      });
      return { id: m.id, name: m.name, region: m.region, probs, dates: days.map((d) => d.date) };
    })
  );

  const models = results.map((r, i) =>
    r.status === 'fulfilled' ? r.value : { ...ENSEMBLE_MODELS[i], probs: [], dates: [] }
  );
  const datesOut = models.find((m) => (m.dates || []).length)?.dates || [];
  return { dates: datesOut, models };
}

/**
 * 逐日计算三家模式的分歧（仅为纯函数，便于测试）。
 * @param {Array<Array<number|null>>} probArrays 每个模式的概率序列
 * @returns {Array<{min:number,max:number,spread:number,label:string}>}
 */
export function ensembleSpread(probArrays = []) {
  const len = Math.max(0, ...probArrays.map((a) => (a || []).length));
  const out = [];
  for (let i = 0; i < len; i++) {
    const vals = probArrays
      .map((a) => a?.[i])
      .filter((v) => Number.isFinite(v));
    if (!vals.length) {
      out.push({ min: null, max: null, spread: null, label: '无数据' });
      continue;
    }
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const spread = max - min;
    const label = spread <= 8 ? '分歧小' : spread <= 18 ? '分歧中' : '分歧大';
    out.push({ min, max, spread, label });
  }
  return out;
}
