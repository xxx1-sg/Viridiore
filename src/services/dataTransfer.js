/**
 * 数据备份 / 恢复：与「导出全部数据」配套，解决「只能导出、无法恢复」的半套问题。
 * 纯本地，文件由用户自己保管；不涉及账号或云端（云同步需后端，见 README 后续项）。
 */
import { trailRepo, prefsStore } from '../core/store.js';
import { idb } from '../core/db.js';
import { feedbackStats, invalidateCalibrationCache } from './calibration.js';
import { customMountains } from '../data/customMountains.js';

export async function buildFullBackup() {
  const [trails, fb] = await Promise.all([trailRepo.list(), feedbackStats()]);
  return {
    kind: 'mossy-backup',
    exportedAt: new Date().toISOString(),
    version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '',
    trails,
    feedback: fb.rows,
    prefs: prefsStore.all,
    customMountains: customMountains()
  };
}

/** 从导出的 JSON 文本恢复；返回统计。兼容旧版 export-data 结构 */
export async function restoreBackup(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error('不是有效的 JSON 文件');
  }
  if (!obj || typeof obj !== 'object') throw new Error('备份内容为空');

  const trails = Array.isArray(obj.trails) ? obj.trails.filter((t) => t && t.id) : [];
  const feedback = Array.isArray(obj.feedback) ? obj.feedback.filter((r) => r && r.id) : [];

  if (trails.length) await idb.bulkPut('trails', trails);
  if (feedback.length) await idb.bulkPut('feedback', feedback);
  if (obj.prefs && typeof obj.prefs === 'object') prefsStore.set(obj.prefs);
  if (Array.isArray(obj.customMountains) && obj.customMountains.length) {
    try {
      localStorage.setItem('mossy.customMountains', JSON.stringify(obj.customMountains));
    } catch {
      /* ignore */
    }
  }
  invalidateCalibrationCache();
  return { trails: trails.length, feedback: feedback.length, prefs: !!obj.prefs };
}
