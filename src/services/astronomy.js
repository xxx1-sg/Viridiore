/**
 * 天文深空工具：银河核心方位、流星雨、光污染粗估。
 *
 * 这些都是**可手算复核**的几何/历法问题，不依赖任何外部接口：
 *   · 银河核心（人马座 A*，RA≈266.4°，Dec≈-29.0°）在不同时刻的高度角，
 *     由地方恒星时 + 赤道/地平坐标变换直接算出；
 *   · 流星雨用国际流星组织（IMO）公开的固定辐射点与峰值日期，不预测、只提示；
 *   · 光污染没有免费的逐点实测接口，这里**按到最近大城市中心的直线距离**做粗估，
 *     并明确标注「粗略估算」，不冒充实测 Bortle。
 */

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** 人马座 A*（银河系中心）的赤道坐标 */
export const GALACTIC_CENTER = { ra: 266.417, dec: -29.008 };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** 儒略日 */
function julianDay(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

/** 格林尼治平恒星时（度，0–360） */
export function gmst(date) {
  const jd = julianDay(date);
  const d = jd - 2451545.0;
  const t = d / 36525;
  let g = 280.46061837 + 360.98564736629 * d + 0.000387933 * t * t - (t * t * t) / 38710000;
  g %= 360;
  return (g + 360) % 360;
}

/** 地方恒星时（度，0–360）。经度东经为正。 */
export function localSiderealTime(date, lon) {
  const lst = gmst(date) + Number(lon);
  return ((lst % 360) + 360) % 360;
}

/**
 * 赤道坐标（RA/Dec，度）转地平坐标（高度/方位，度）。
 * 方位角自正北顺时针（0=北，90=东，180=南，270=西）。
 */
export function altAz(raDeg, decDeg, lstDeg, latDeg) {
  const H = (lstDeg - raDeg) * RAD; // 时角
  const dec = decDeg * RAD;
  const lat = latDeg * RAD;
  const sinAlt = Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(H);
  const alt = Math.asin(clamp(sinAlt, -1, 1));
  // Meeus：A = atan2(sinH, cosH·sinφ − tanδ·cosφ)，自南向西为正；转成自北顺时针
  const a = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat));
  const az = ((a * DEG) + 180 + 360) % 360;
  return { alt: alt * DEG, az };
}

/**
 * 银河核心在观测夜里的最高高度与时刻。
 * @param {Date} date 观测日（会取该日夜 ~ 次日凌晨）
 * @param {number} lat
 * @param {number} lon
 * @param {{sunset?:Date, sunrise?:Date}} [sun]
 */
export function galacticCenter(date, lat, lon, sun = {}) {
  const base = new Date(date);
  base.setHours(0, 0, 0, 0);
  // 观测窗：日落后 1 小时 → 次日日出前 1 小时；没有日出日落时退化为 21:00→05:00
  let from = new Date(base.getTime() + 21 * 3600000);
  let to = new Date(base.getTime() + 29 * 3600000); // 次日 05:00
  if (sun.sunset instanceof Date && sun.sunrise instanceof Date) {
    const s = sun.sunset.getTime() + 3600000;
    const e = sun.sunrise.getTime() - 3600000;
    if (e > s) {
      from = new Date(s);
      to = new Date(e);
    }
  }

  let best = { alt: -90, time: from };
  for (let t = from.getTime(); t <= to.getTime(); t += 10 * 60000) {
    const d = new Date(t);
    const lst = localSiderealTime(d, lon);
    const { alt } = altAz(GALACTIC_CENTER.ra, GALACTIC_CENTER.dec, lst, lat);
    if (alt > best.alt) best = { alt, time: d };
  }

  const maxAlt = Math.round(best.alt);
  // 华南（北纬 ~22.5°）银河核心中天高度约 38°，10° 以上肉眼可辨银河带
  const visible = maxAlt >= 10;
  const quality = maxAlt >= 30 ? 'good' : maxAlt >= 15 ? 'fair' : visible ? 'low' : 'none';
  return {
    maxAlt,
    maxAltTime: best.time,
    visible,
    quality,
    window: { from, to }
  };
}

/**
 * 主要流星雨（IMO 公开数据：辐射点赤经/赤纬、峰值、活跃期宽度、ZHR）。
 * ZHR 为理想黑暗天空下的理论值，实际会被月光和城市光污染大幅削弱。
 */
export const METEOR_SHOWERS = [
  { name: '象限仪座流星雨', peak: [1, 3], ra: 230, dec: 49, zhr: 120, radius: 6 },
  { name: '天琴座流星雨', peak: [4, 22], ra: 271, dec: 34, zhr: 18, radius: 5 },
  { name: '宝瓶座η流星雨', peak: [5, 6], ra: 338, dec: -1, zhr: 50, radius: 12 },
  { name: '南宝瓶座δ流星雨', peak: [7, 30], ra: 340, dec: -16, zhr: 25, radius: 14 },
  { name: '英仙座流星雨', peak: [8, 12], ra: 48, dec: 58, zhr: 100, radius: 16 },
  { name: '天龙座流星雨', peak: [10, 8], ra: 262, dec: 54, zhr: 10, radius: 3 },
  { name: '猎户座流星雨', peak: [10, 21], ra: 95, dec: 16, zhr: 20, radius: 12 },
  { name: '狮子座流星雨', peak: [11, 17], ra: 152, dec: 22, zhr: 15, radius: 10 },
  { name: '双子座流星雨', peak: [12, 14], ra: 112, dec: 33, zhr: 150, radius: 8 },
  { name: '小熊座流星雨', peak: [12, 22], ra: 217, dec: 76, zhr: 10, radius: 5 }
];

/** 观测日是否落在某流星雨的活跃期内（跨年边界也判对） */
function activeOffset(shower, date) {
  const [pm, pd] = shower.peak;
  const year = date.getFullYear();
  const peak = new Date(year, pm - 1, pd, 2, 0, 0);
  const diffDays = (date.getTime() - peak.getTime()) / 86400000;
  // 兼容跨年（如象限仪座：峰值 1/3，活跃期从去年 12/28 起）
  for (const shift of [-365, 0, 365]) {
    const d = diffDays - shift;
    if (Math.abs(d) <= shower.radius) return d;
  }
  return null;
}

/**
 * 给定观测夜，返回活跃的流星雨（含凌晨 2 点辐射点高度角）。
 * @param {Date} date 观测日
 * @param {number} lat
 * @param {number} lon
 */
export function activeMeteorShowers(date, lat, lon) {
  const list = [];
  for (const shower of METEOR_SHOWERS) {
    const off = activeOffset(shower, date);
    if (off == null) continue;
    // 凌晨 2 点辐射点高度最能代表上半夜后的观测条件
    const d2 = new Date(date);
    d2.setHours(2, 0, 0, 0);
    const lst = localSiderealTime(d2, lon);
    const { alt, az } = altAz(shower.ra, shower.dec, lst, lat);
    const [pm, pd] = shower.peak;
    list.push({
      name: shower.name,
      peakLabel: `${pm}/${pd}`,
      zhr: shower.zhr,
      radiantAlt: Math.round(alt),
      radiantAz: Math.round(az),
      offsetDays: off,
      isPeak: Math.abs(off) < 1,
      visible: alt >= 10
    });
  }
  return list.sort((a, b) => Math.abs(a.offsetDays) - Math.abs(b.offsetDays));
}

/**
 * 大城市中心（用于光污染距离粗估）。坐标取自公开城市点位。
 */
const CITY_CENTERS = [
  { name: '深圳', lat: 22.5431, lon: 114.0579 },
  { name: '香港', lat: 22.3193, lon: 114.1694 },
  { name: '广州', lat: 23.1291, lon: 113.2644 },
  { name: '东莞', lat: 23.0207, lon: 113.7518 },
  { name: '惠州', lat: 23.1115, lon: 114.4162 },
  { name: '珠海', lat: 22.2707, lon: 113.5767 },
  { name: '澳门', lat: 22.1987, lon: 113.5439 }
];

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * 光污染粗估：按到最近城市中心的直线距离映射到 Bortle 等级。
 * 明确是「粗估」——真实天空亮度还受山体遮挡、局部灯源影响，不替代实测。
 */
export function estimateLightPollution(lat, lon) {
  let nearest = null;
  let bestKm = Infinity;
  for (const c of CITY_CENTERS) {
    const km = haversineKm(lat, lon, c.lat, c.lon);
    if (km < bestKm) {
      bestKm = km;
      nearest = c;
    }
  }
  const km = Math.round(bestKm);
  let bortle;
  if (km < 8) bortle = 8;
  else if (km < 20) bortle = 7;
  else if (km < 35) bortle = 6;
  else if (km < 55) bortle = 5;
  else if (km < 80) bortle = 4;
  else bortle = 3;
  const label =
    bortle >= 8
      ? '城区天空'
      : bortle === 7
        ? '市郊过渡'
        : bortle === 6
          ? '亮郊'
          : bortle === 5
            ? '郊野'
            : bortle === 4
              ? '乡村'
              : '较暗';
  return {
    bortle,
    label,
    nearestCity: nearest?.name || '',
    distanceKm: km,
    note: `按离最近城市中心（${nearest?.name || '—'}）约 ${km} km 粗略估算，非实测`
  };
}

/** 月光对观星的干扰等级 */
export function moonInterference(moonIllum = 0) {
  const m = clamp(Number(moonIllum) || 0, 0, 1);
  if (m < 0.15) return { level: 'none', label: '几乎无月光', penalty: 0 };
  if (m < 0.4) return { level: 'low', label: '月光较弱', penalty: 0.2 };
  if (m < 0.7) return { level: 'mid', label: '月光中等', penalty: 0.5 };
  return { level: 'high', label: '月光很强', penalty: 0.85 };
}

/**
 * 观星综合摘要，供界面一次取用。
 * @param {{date:Date, lat:number, lon:number, moonIllum?:number, cloudCover?:number, sun?:{sunset?:Date, sunrise?:Date}}} p
 */
export function astroSummary({ date, lat, lon, moonIllum = 0, cloudCover = null, sun = {} }) {
  const gc = galacticCenter(date, lat, lon, sun);
  const showers = activeMeteorShowers(date, lat, lon);
  const light = estimateLightPollution(lat, lon);
  const moon = moonInterference(moonIllum);

  // 银河可见度：核心高度 + 月光 + 云量 综合成一个 0–100 的“能不能拍”分
  let score = 100;
  if (!gc.visible) score = 0;
  else {
    score -= Math.max(0, 38 - gc.maxAlt) * 1.4; // 离中天越远越吃亏
    score -= moon.penalty * 45;
    if (Number.isFinite(cloudCover)) score -= clamp((cloudCover - 15) / 85, 0, 1) * 60;
    score -= Math.max(0, light.bortle - 4) * 8;
  }
  score = Math.round(clamp(score, 0, 100));
  const verdict =
    !gc.visible ? '银河核心在地平线下' : score >= 65 ? '值得专程拍' : score >= 40 ? '可以一试' : '条件一般';

  return {
    galactic: gc,
    showers,
    light,
    moon,
    score,
    verdict
  };
}
