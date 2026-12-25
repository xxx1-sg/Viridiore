/**
 * 轨迹几何：点与折线的距离。用于「上山中」的偏航提醒。
 *
 * 用局部等距投影（equirectangular）把经纬度换成米，再算点到线段的距离。
 * 在几公里的范围内误差远小于 GPS 自身精度，够用且无需依赖。
 */

const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LON = 111320;

/** 两点球面距离（米） */
export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** 点到线段（米）的最近距离，point/seg 均为 {lat,lon} */
function pointToSegment(pLat, pLon, aLat, aLon, bLat, bLon) {
  const lat0 = (pLat * Math.PI) / 180;
  const kx = Math.cos(lat0) * M_PER_DEG_LON;
  const ky = M_PER_DEG_LAT;
  const ax = (aLon - pLon) * kx;
  const ay = (aLat - pLat) * ky;
  const bx = (bLon - pLon) * kx;
  const by = (bLat - pLat) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.sqrt(cx * cx + cy * cy);
}

/**
 * 点到折线的最近距离（米）。points 需为 [{lat,lon}, ...]。
 * 少于 1 个点返回 Infinity；单点退化为点距。
 */
export function distanceToPolyline(lat, lon, points = []) {
  const pts = (points || []).filter(
    (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon)
  );
  if (!pts.length) return Infinity;
  if (pts.length === 1) return haversineMeters(lat, lon, pts[0].lat, pts[0].lon);
  let min = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const d = pointToSegment(lat, lon, a.lat, a.lon, b.lat, b.lon);
    if (d < min) min = d;
  }
  return min;
}

/** 折线总长（米） */
export function polylineLengthMeters(points = []) {
  const pts = (points || []).filter(
    (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon)
  );
  let sum = 0;
  for (let i = 1; i < pts.length; i++) {
    sum += haversineMeters(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon);
  }
  return sum;
}
