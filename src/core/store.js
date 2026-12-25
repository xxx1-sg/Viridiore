/**
 * 数据仓库层 + 轻量事件总线 + 本地设置
 */
import { idb, safeAll, safePut } from './db.js';
import { config } from '../config.js';

const uid = (prefix = 'id') =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/* ---------------- 事件总线 ---------------- */
const listeners = new Map();

export const bus = {
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => listeners.get(event)?.delete(fn);
  },
  emit(event, payload) {
    listeners.get(event)?.forEach((fn) => {
      try {
        fn(payload);
      } catch (err) {
        console.warn('[bus]', event, err);
      }
    });
  }
};

/* ---------------- 本地设置（轻量偏好） ---------------- */
const PREF_KEY = 'mossy.prefs';

const defaultPrefs = {
  theme: 'auto',
  voice: true,
  notifications: false,
  autoRefresh: true,
  units: 'metric',
  lastPage: 'home',
  onboarded: false,
  homeCity: '深圳'
};

let prefs = { ...defaultPrefs };

try {
  prefs = { ...defaultPrefs, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') };
} catch {
  prefs = { ...defaultPrefs };
}

export const prefsStore = {
  get all() {
    return { ...prefs };
  },
  get(key, fallback) {
    return prefs[key] === undefined ? fallback : prefs[key];
  },
  set(patch) {
    prefs = { ...prefs, ...patch };
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    bus.emit('prefs:change', prefs);
    return prefs;
  }
};

/* ---------------- 轨迹 ---------------- */
export const trailRepo = {
  async list() {
    const items = await safeAll('trails');
    return items.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  },
  async save(trail) {
    const record = {
      id: trail.id || uid('trail'),
      name: trail.name || '未命名轨迹',
      points: trail.points || [],
      stats: trail.stats || {},
      startedAt: trail.startedAt || Date.now(),
      endedAt: trail.endedAt || Date.now(),
      note: trail.note || '',
      // 关联到哪座山：上山中页用它找「上次同山的轨迹」做偏航对照
      mountainId: trail.mountainId || null,
      mountainName: trail.mountainName || '',
      // 云同步靠它判断"谁的版本更新"，没有它就只能按到达顺序覆盖
      updatedAt: trail.updatedAt || Date.now()
    };
    await safePut('trails', record);
    // 这条记录被重写过，之前的删除墓碑作废
    clearTombstones([record.id]);
    bus.emit('trail:change', record);
    bus.emit('data:change', { kind: 'trail' });
    return record;
  },
  async remove(id) {
    await idb.remove('trails', id).catch(() => {});
    // 留墓碑：否则另一台设备同步时，服务器上"没有这条"会被当成"该上传"
    recordTombstone(id);
    bus.emit('trail:change', null);
    bus.emit('data:change', { kind: 'trail' });
  },
  async get(id) {
    return idb.get('trails', id).catch(() => null);
  }
};

/* ---------------- 轨迹删除墓碑（云同步用） ---------------- */

/**
 * 本地是硬删的，但删除得能传播到别的设备。
 * 墓碑记在本地，同步时作为 deletedAt 上传，服务器据此把这条标记为已删除。
 */
export const TOMBSTONE_KEY = 'mossy.trail.tombstones';

export function readTombstones() {
  try {
    const list = JSON.parse(localStorage.getItem(TOMBSTONE_KEY) || '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((t) => t && typeof t.id === 'string' && Number.isFinite(Number(t.deletedAt)));
  } catch {
    return [];
  }
}

function recordTombstone(id) {
  try {
    const next = readTombstones().filter((t) => t.id !== id);
    next.push({ id, deletedAt: Date.now() });
    // 墓碑不该无限长：留最近 500 条，足够覆盖同步窗口
    localStorage.setItem(TOMBSTONE_KEY, JSON.stringify(next.slice(-500)));
  } catch {
    /* 存不下不影响本地删除 */
  }
}

/** 传 ids 清指定墓碑；不传则清全部（推送成功后整体清账） */
export function clearTombstones(ids) {
  try {
    if (!ids) {
      localStorage.removeItem(TOMBSTONE_KEY);
      return;
    }
    const drop = new Set(ids);
    if (!drop.size) return;
    const next = readTombstones().filter((t) => !drop.has(t.id));
    localStorage.setItem(TOMBSTONE_KEY, JSON.stringify(next));
  } catch {
    /* 忽略 */
  }
}

/* ---------------- 通用缓存（带 TTL） ---------------- */
export const cacheRepo = {
  async get(key) {
    const item = await idb.get('cache', key).catch(() => null);
    if (!item) return null;
    if (item.expireAt && item.expireAt < Date.now()) return null;
    return item.value;
  },
  /** 取「过期也认」的旧值：断网时用来显示最后一次已知数据，而不是空白 */
  async getStale(key) {
    const item = await idb.get('cache', key).catch(() => null);
    return item?.value || null;
  },
  async set(key, value, ttlSeconds = 600) {
    await safePut('cache', {
      key,
      value,
      expireAt: Date.now() + ttlSeconds * 1000
    });
    return value;
  },
  async clear() {
    await idb.clear('cache').catch(() => {});
  }
};

/** 一键清除 */
export async function clearAllData() {
  for (const store of ['trails', 'feedback', 'cache', 'predictions', 'photos']) {
    await idb.clear(store).catch(() => {});
  }
  try {
    localStorage.removeItem('mossy.customMountains');
    localStorage.removeItem('mossy.reminders');
    localStorage.removeItem('mossy.dismissedPredictions');
  } catch {
    /* ignore */
  }
  prefsStore.set({ onboarded: true });
}

export { uid, config };
