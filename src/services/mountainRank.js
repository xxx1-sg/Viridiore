/**
 * 全城山头排行：一眼回答「今晚/明早去哪座山」。
 *
 * 对每座山峰（内置 + 自定义）取同一时段的真实预报，复用追光模型算概率，
 * 取各自的「下一个未过期窗口」，按概率排序。结果按模式缓存 5 分钟，
 * 切换云海/日出/星空不需要重新联网。
 *
 * 取数用并发上限 4，避免一次性打满 12+ 个请求；失败的山直接跳过，
 * 有几座算几座，不编数据。
 */
import { allMountains } from '../data/customMountains.js';
import { fetchOpenMeteo } from './openmeteo.js';
import { rankDays, isWindowPast } from './chase.js';
import { calibrationFor } from './calibration.js';

const TTL = 5 * 60 * 1000;
const CONCURRENCY = 4;

let cache = { at: 0, map: null };

async function pool(items, limit, worker) {
  const out = new Array(items.length);
  let i = 0;
  const run = async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = await worker(items[idx], idx);
      } catch {
        out[idx] = null;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

async function loadRaw(force) {
  if (!force && cache.map && Date.now() - cache.at < TTL) return cache.map;
  const list = allMountains();
  const entries = await pool(list, CONCURRENCY, async (m) => {
    // 排行只要逐日预报 + 层结：直接用 Open-Meteo 单次取数，
    // 不走 loadWeather，避免配了和风 Key 时一次性打出数十个和风请求撞额度。
    const wx = await fetchOpenMeteo(m.lat, m.lon, m.name);
    return { mountain: m, daily: wx.daily, source: wx.source };
  });
  const map = new Map();
  entries
    .filter((e) => e && Array.isArray(e.daily) && e.daily.length)
    .forEach((e) => map.set(e.mountain.id, e));
  cache = { at: Date.now(), map };
  return map;
}

/**
 * @param {{mode?:string, force?:boolean, date?:string|Date}} opts
 *   date 指定「哪一天」（YYYY-MM-DD 或 Date）；不传则取各自的下一个未过期窗口。
 * @returns {Promise<Array<{mountain:object, probability:number, grade:object, verdict:string, index:number, date:string, mode:string}>>}
 */
export async function rankAcrossMountains({ mode = 'cloudsea', force = false, date = null } = {}) {
  const map = await loadRaw(force);
  const now = Date.now();
  // Date 对象要按本地时区转成 YYYY-MM-DD；直接 String(date) 会得到 "Wed Dec 17…"
  const wanted = date
    ? date instanceof Date
      ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
          date.getDate()
        ).padStart(2, '0')}`
      : String(date).slice(0, 10)
    : null;
  const rows = [];
  for (const { mountain, daily, source } of map.values()) {
    let calib = { offset: 0, n: 0 };
    try {
      calib = await calibrationFor(mountain.id, mode);
    } catch {
      /* 校准不可用就用默认 */
    }
    const ranked = rankDays(daily, mode, { mountain, source, calibration: calib });
    const target = wanted
      ? ranked.all.find((d) => String(d.day.date).slice(0, 10) === wanted)
      : ranked.all.find((d) => !isWindowPast(d.day, d.index, mode, mountain, now)) || ranked.all[0];
    if (!target) continue;
    rows.push({
      mountain,
      probability: target.probability,
      grade: target.grade,
      verdict: target.verdict,
      index: target.index,
      date: target.day.date,
      mode
    });
  }
  rows.sort((a, b) => b.probability - a.probability);
  return rows;
}

export function clearRankCache() {
  cache = { at: 0, map: null };
}
