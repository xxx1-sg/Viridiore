/**
 * 海岸山海的「海况」数据（Open-Meteo Marine）。
 *
 * 为什么只给海况、不承诺潮汐：Open-Meteo 的免费海洋接口提供浪高 / 浪向 / 周期 /
 * 海表温度 / 风浪高，但**不提供潮位**。与其编一个假的潮汐曲线，不如老老实实给
 * 「浪有多大、海水多冷、风向如何」——这对海边看日出、涉水段、拍照安全更有用。
 *
 * 海洋接口只在海面格点有数据；若目标点落在陆地，多半返回 null。取不到就返回 null，
 * 界面上整块隐藏，不用占位符糊弄。
 */

const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const TIMEOUT = 9000;
const TIMEZONE = 'Asia/Shanghai';

const HOURLY = [
  'wave_height',
  'wave_direction',
  'wave_period',
  'wind_wave_height',
  'sea_surface_temperature'
];

const DAILY = ['wave_height_max', 'wave_period_max', 'wave_direction_dominant'];

const DIRS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];

/** 角度 → 中文方位（自正北顺时针） */
export function marineDirLabel(deg) {
  const d = Number(deg);
  if (!Number.isFinite(d)) return '';
  return DIRS[Math.round((((d % 360) + 360) % 360) / 45) % 8] + '向';
}

/** 浪高级别 → 中文描述（近岸安全提示用） */
export function waveLevel(height) {
  const h = Number(height);
  if (!Number.isFinite(h)) return '';
  if (h < 0.3) return '平静';
  if (h < 0.8) return '轻浪';
  if (h < 1.5) return '中浪';
  if (h < 2.5) return '大浪';
  return '巨浪';
}

/** 海洋接口返回 → 页面结构。无浪高数据时返回 null。 */
export function parseMarine(forecast) {
  if (!forecast || !forecast.hourly) return null;
  const h = forecast.hourly;
  const times = (h.time || []).map((s) => new Date(s));
  const heights = (h.wave_height || []).map((v) => (Number.isFinite(v) ? Number(v) : NaN));
  const hasAny = heights.some((v) => Number.isFinite(v));
  if (!hasAny) return null;

  // 找离现在最近的一个小时
  const now = Date.now();
  let idx = -1;
  let bestDiff = Infinity;
  times.forEach((t, i) => {
    if (!Number.isFinite(heights[i])) return;
    const diff = Math.abs(t.getTime() - now);
    if (diff < bestDiff) {
      bestDiff = diff;
      idx = i;
    }
  });
  if (idx < 0) idx = heights.findIndex((v) => Number.isFinite(v));

  const nowBlock = {
    height: Number(heights[idx].toFixed(1)),
    period: Number.isFinite(Number(h.wave_period?.[idx])) ? Number(h.wave_period[idx]) : null,
    direction: marineDirLabel(h.wave_direction?.[idx]),
    windWave: Number.isFinite(Number(h.wind_wave_height?.[idx]))
      ? Number(Number(h.wind_wave_height[idx]).toFixed(1))
      : null,
    seaTemp: Number.isFinite(Number(h.sea_surface_temperature?.[idx]))
      ? Number(Number(h.sea_surface_temperature[idx]).toFixed(1))
      : null,
    level: waveLevel(heights[idx])
  };

  const hourly = times
    .map((t, i) => ({
      time: t,
      height: Number.isFinite(heights[i]) ? Number(heights[i].toFixed(1)) : null
    }))
    .filter((p) => p.height != null)
    .slice(0, 24);

  const d = forecast.daily || {};
  const dailyMax = (d.time || []).map((dateStr, i) => ({
    date: String(dateStr).slice(0, 10),
    maxHeight: Number.isFinite(Number(d.wave_height_max?.[i]))
      ? Number(Number(d.wave_height_max[i]).toFixed(1))
      : null,
    direction: marineDirLabel(d.wave_direction_dominant?.[i])
  }));

  return {
    providerName: 'Open-Meteo Marine',
    now: nowBlock,
    hourly,
    dailyMax
  };
}

async function getJson(url, params) {
  const u = new URL(url);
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
    if (!res.ok) throw new Error(`海况接口返回 ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function kmBetween(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

async function fetchAt(lat, lon) {
  const data = await getJson(MARINE_URL, {
    latitude: Number(lat).toFixed(4),
    longitude: Number(lon).toFixed(4),
    hourly: HOURLY.join(','),
    daily: DAILY.join(','),
    timezone: TIMEZONE,
    forecast_days: 7
  });
  return parseMarine(data);
}

/**
 * 拉取某坐标附近的海况。
 *
 * 海岸山的山顶坐标多半落在陆地格点，海洋接口会返回空。这里按「本身 → 南 → 东南 →
 * 东 → 西南」依次向近岸海域采样（华南近海多在山体南 / 东侧），取第一个有浪高的点，
 * 并标注它离山体的大致距离，不假装山顶就能取到。
 * @param {number} lat
 * @param {number} lon
 */
export async function fetchMarine(lat, lon) {
  const candidates = [
    [0, 0],
    [-0.06, 0], // 南
    [-0.06, 0.06], // 东南
    [0, 0.06], // 东
    [-0.06, -0.06] // 西南
  ];
  for (const [dLat, dLon] of candidates) {
    try {
      const data = await fetchAt(lat + dLat, lon + dLon);
      if (data) {
        const km = kmBetween(lat, lon, lat + dLat, lon + dLon);
        data.sampledKm = Math.round(km);
        data.approx = km > 0.5;
        return data;
      }
    } catch {
      /* 单点失败继续试下一个方向 */
    }
  }
  return null;
}

/** 是否海岸山（用于决定是否展示海况区块） */
export function isCoastalMountain(mountain) {
  const tags = Array.isArray(mountain?.tags) ? mountain.tags : [];
  return tags.some((t) => /海景|海岸|海边|海岛/.test(String(t)));
}
