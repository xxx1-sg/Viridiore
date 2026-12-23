/**
 * 全局轨迹会话
 *
 * 轨迹页负责「开始 / 暂停 / 保存」，上山中页负责「看状态 / 报平安」——
 * 两个页面读的必须是同一个 tracker 实例，否则切页就丢记录。
 * 这里把唯一的实例和订阅抽出来，页面只订阅事件，不再各自 new 一个。
 */
import { TrailTracker } from './tracker.js';

let tracker = null;
const listeners = new Set();

const snapshot = {
  stats: null,
  points: [],
  status: { running: false, paused: false, pointCount: 0 },
  error: null
};

function emit(type, payload) {
  for (const fn of listeners) {
    try {
      fn(type, payload);
    } catch (err) {
      console.warn('[session] 订阅回调失败', err);
    }
  }
}

export function getTrailTracker() {
  if (tracker) return tracker;
  tracker = new TrailTracker({
    onUpdate: (stats, points) => {
      snapshot.stats = stats;
      snapshot.points = points || [];
      emit('update', { stats, points: snapshot.points });
    },
    onStatus: (status) => {
      snapshot.status = status;
      // 新一次记录开始时清掉上一次的点和统计，避免上山中页显示旧数据
      if (status?.running && !status.pointCount) {
        snapshot.points = [];
        snapshot.stats = null;
      }
      emit('status', status);
    },
    onError: (err) => {
      snapshot.error = err;
      emit('error', err);
    }
  });
  return tracker;
}

export function trailSnapshot() {
  return snapshot;
}

/** 订阅轨迹事件；返回取消订阅函数 */
export function onTrailEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}