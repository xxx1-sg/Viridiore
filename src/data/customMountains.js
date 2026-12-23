/**
 * 自定义山峰：内置 12 座之外，允许用户添加自己的山头。
 * 存在 localStorage（同步读取），因为 page.template() 是同步渲染的。
 */
import { MOUNTAINS } from './mountains.js';

const KEY = 'mossy.customMountains';

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((m) => m && m.id && m.name) : [];
  } catch {
    return [];
  }
}

function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* 忽略配额错误 */
  }
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function customMountains() {
  return read();
}

/** 内置 + 自定义，供渲染与匹配统一使用 */
export function allMountains() {
  return [...MOUNTAINS, ...read()];
}

export function findMountain(id) {
  return allMountains().find((m) => m.id === id) || MOUNTAINS[0];
}

export function addCustomMountain(input) {
  const name = String(input.name || '').trim();
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  if (!name) throw new Error('请填写山名');
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('请填写有效的经纬度');
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('经纬度超出范围');
  const elevation = Number(input.elevation) || 0;
  const hours = Number(input.hours) || 3;
  const distance = Number(input.distance);
  const rec = {
    id: `custom_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    name,
    elevation,
    valleyElevation: Math.min(elevation * 0.1, 100),
    lat,
    lon,
    area: String(input.area || '自定义'),
    season: '',
    desc: String(input.desc || `${name}（自定义山峰）`),
    tags: ['自定义'],
    difficulty: Number(input.difficulty) || 3,
    custom: true,
    route: {
      // 0 = 用户没填。界面上显示「距离未填」，不要拿 0 冒充真实里程。
      distance: Number.isFinite(distance) && distance > 0 ? Number(distance.toFixed(1)) : 0,
      ascent: Math.max(0, Math.round(elevation * 0.8)),
      hours
    },
    travel: {
      ascentHours: Math.max(0.5, hours / 2),
      trailheads: [name],
      drive: { nav: '', parking: '' },
      transit: { level: 'none', label: '', note: '' },
      taxi: '',
      gear: ['登山鞋', '饮水', '头灯'],
      safety: ['自定义山峰，路线与路况请自行核实']
    }
  };
  const list = read();
  list.push(rec);
  write(list);
  return rec;
}

export function removeCustomMountain(id) {
  write(read().filter((m) => m.id !== id));
}

/** 距离某坐标最近的 N 座山（内置 + 自定义） */
export function nearestMountains(lat, lon, n = 3) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
  return allMountains()
    .map((m) => ({ mountain: m, distance: haversine(lat, lon, m.lat, m.lon) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, n);
}
