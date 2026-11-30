/**
 * 照片墙：上山拍的照片存在本机 IndexedDB（压缩后的 DataURL），不上传、不需要账号。
 */
import { idb, safeAll } from '../core/db.js';

export async function addPhoto({ dataUrl, trailId = '', caption = '' }) {
  if (!dataUrl) throw new Error('照片为空');
  const rec = {
    id: `ph_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    dataUrl,
    trailId,
    caption,
    ts: Date.now()
  };
  await idb.put('photos', rec);
  return rec;
}

export async function listPhotos() {
  const all = await safeAll('photos');
  return all.sort((a, b) => b.ts - a.ts);
}

export async function removePhoto(id) {
  await idb.remove('photos', id).catch(() => {});
}
