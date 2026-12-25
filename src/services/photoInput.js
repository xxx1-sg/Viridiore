/**
 * 把用户选择的图片文件读成压缩后的 DataURL（最长边 1280px、JPEG）。
 * 目的：照片要进 IndexedDB，原图动辄几 MB 会把配额撑爆。
 * 只在浏览器环境可用；读取失败抛错，由调用方提示。
 */
export async function readImageAsDataUrl(file, { maxPx = 1280, quality = 0.82 } = {}) {
  if (!file) throw new Error('没有选择图片');
  const raw = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('读取图片失败'));
    fr.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('图片解码失败'));
    im.src = raw;
  });

  const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  try {
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return raw; // 极端情况下退回原图
  }
}
