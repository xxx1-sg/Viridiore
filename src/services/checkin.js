/**
 * 打卡实拍飞轮。
 *
 * 「看到了 / 白跑一趟」本来只是一个布尔值。这里把它升级成一条带照片的打卡：
 *   · 照片、时间、一句话都只存本机（IndexedDB），默认不上传；
 *   · 打卡同时写一条 feedback 样本，喂给本地校准（calibration.js）——飞轮不变；
 *   · 用户主动「导出打卡样本」时，只导出白名单字段 + hasPhoto(0/1)，不含坐标与原文。
 *
 * 这是产品里唯一能形成网络效应的东西，但仍坚持"离线 + 主动导出"，不偷偷上报。
 */
import { safeAll, safePut } from '../core/db.js';
import { bus } from '../core/store.js';
import { addPhoto } from './photoStore.js';
import { recordFeedback } from './calibration.js';
import { buildExportBundle, summarizeSamples, toAnonymousSample } from './feedback.js';

const STORE = 'checkins';

/**
 * 记录一次打卡。
 * @param {{mountainId:string, mountainName?:string, mode:string, date:string,
 *   predicted:number, observed:boolean|number, note?:string, photoDataUrl?:string|null}} p
 */
export async function recordCheckin({
  mountainId,
  mountainName = '',
  mode,
  date,
  predicted,
  observed,
  note = '',
  photoDataUrl = null
}) {
  let photoId = null;
  if (photoDataUrl) {
    try {
      const p = await addPhoto({ dataUrl: photoDataUrl, caption: `${mountainName || mountainId} ${date}` });
      photoId = p.id;
    } catch {
      photoId = null; // 存照片失败不阻断打卡本身
    }
  }

  const rec = {
    id: `${mountainId}_${mode}_${date}`,
    mountainId,
    mountainName,
    mode,
    date,
    predicted: Math.round(Number(predicted) || 0),
    observed: observed ? 1 : 0,
    note: String(note || '').slice(0, 200),
    photoId,
    ts: Date.now()
  };
  await safePut(STORE, rec);

  // 同步喂给本地校准飞轮（feedback store），两处口径一致
  await recordFeedback({ mountainId, mode, date, predicted, observed, source: 'live' });

  bus.emit('data:change', { kind: 'checkin' });
  return rec;
}

export async function listCheckins() {
  const all = await safeAll(STORE);
  return all.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

/** 打卡统计：复用 feedback 的汇总逻辑（忽略照片字段） */
export async function checkinStats() {
  const rows = await listCheckins();
  return { total: rows.length, rows, summary: summarizeSamples(rows) };
}

/**
 * 单条打卡 → 匿名样本（纯函数，便于单测）。
 * 白名单由 feedback.toAnonymousSample 兜底；这里只额外补一个 hasPhoto(0/1)。
 * 绝不含照片本身、photoId、坐标或一句话原文。
 */
export function toCheckinSample(row = {}) {
  return toAnonymousSample({ ...row, hasPhoto: row.photoId ? 1 : 0 });
}

/** 打卡 → 匿名导出 bundle（纯函数）。 */
export function buildCheckinBundle(rows = [], meta = {}) {
  return buildExportBundle(rows.map(toCheckinSample), meta);
}

/** 构造匿名打卡导出 bundle：只含白名单字段 + hasPhoto(0/1) */
export async function exportCheckins({ appVersion = null } = {}) {
  const rows = await listCheckins();
  return buildCheckinBundle(rows, { appVersion });
}
