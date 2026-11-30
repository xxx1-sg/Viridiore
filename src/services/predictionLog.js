/**
 * 本地预测日志：记住"我给哪天、哪座山、多大概率"，
 * 用于第二天主动问一句"昨天去看了吗？"——这是反馈飞轮的入口。
 * id 与 feedback 的 id 保持一致（mountainId_mode_date），便于对齐。
 */
import { safeAll, safePut } from '../core/db.js';

const STORE = 'predictions';
const DISMISS_KEY = 'mossy.dismissedPredictions';

function readDismissed() {
  try {
    const a = JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]');
    return new Set(Array.isArray(a) ? a : []);
  } catch {
    return new Set();
  }
}

/** 用户点「忽略」：这条预测不再反复提示（不影响校准数据） */
export function dismissPrediction(id) {
  if (!id) return;
  const set = readDismissed();
  set.add(id);
  try {
    localStorage.setItem(DISMISS_KEY, JSON.stringify([...set].slice(-300)));
  } catch {
    /* ignore */
  }
}

export function ymd(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export async function logPrediction({ mountainId, mode, date, probability }) {
  if (!mountainId || !mode || !date) return null;
  const record = {
    id: `${mountainId}_${mode}_${date}`,
    mountainId,
    mode,
    date,
    predicted: Math.round(Number(probability) || 0),
    ts: Date.now()
  };
  await safePut(STORE, record);
  return record;
}

/** 已经过去、但还没打卡的预测（最近 14 天内，最多 5 条） */
export async function pendingCheckins() {
  const [all, fb] = await Promise.all([safeAll(STORE), safeAll('feedback')]);
  const done = new Set(fb.map((r) => r.id));
  const dismissed = readDismissed();
  const today = ymd();
  return all
    .filter((p) => p.date < today && !done.has(p.id) && !dismissed.has(p.id))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 5);
}
