/**
 * 打卡实拍飞轮 —— 匿名导出边界与 bundle 结构。
 * 重点是：匿名样本只能带 hasPhoto(0/1)，绝不能带上照片、photoId、坐标或一句话原文。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { toCheckinSample, buildCheckinBundle } from '../src/services/checkin.js';

test('toCheckinSample：只保留白名单 + hasPhoto(0/1)，丢弃照片/坐标/文字', () => {
  const s = toCheckinSample({
    id: 'wutong_cloudsea_2026-11-02',
    mountainId: 'wutong',
    mountainName: '梧桐山',
    mode: 'cloudsea',
    date: '2026-11-02',
    predicted: '62',
    observed: true,
    note: '云海很好看',
    photoId: 'ph_abc',
    photoDataUrl: 'data:image/jpeg;base64,xxxx',
    lat: 22.58,
    lon: 114.2,
    ts: 123
  });
  assert.deepEqual(
    Object.keys(s).sort(),
    ['date', 'hasPhoto', 'mode', 'mountainId', 'observed', 'predicted', 'source', 'ts'].sort()
  );
  assert.equal(s.hasPhoto, 1);
  for (const k of ['photoId', 'photoDataUrl', 'note', 'lat', 'lon', 'mountainName', 'id']) {
    assert.equal(k in s, false, `不应导出字段 ${k}`);
  }
});

test('toCheckinSample：无照片时 hasPhoto=0', () => {
  const s = toCheckinSample({
    mountainId: 'a',
    mode: 'stars',
    date: '2026-11-03',
    predicted: 30,
    observed: 0,
    photoId: null
  });
  assert.equal(s.hasPhoto, 0);
});

test('buildCheckinBundle：basis=user、条数与 summary 正确，且不泄漏照片', () => {
  const rows = [
    { mountainId: 'a', mode: 'cloudsea', date: '2026-11-01', predicted: 60, observed: 1, photoId: 'ph1' },
    { mountainId: 'b', mode: 'sunrise', date: '2026-11-02', predicted: 40, observed: 0 }
  ];
  const bundle = buildCheckinBundle(rows, { appVersion: '2.7.0' });
  assert.equal(bundle.basis, 'user');
  assert.equal(bundle.appVersion, '2.7.0');
  assert.equal(bundle.samples.length, 2);
  assert.equal(bundle.summary.n, 2);
  assert.equal(bundle.samples[0].hasPhoto, 1);
  assert.equal(bundle.samples[1].hasPhoto, 0);
  for (const s of bundle.samples) {
    assert.equal('photoId' in s, false);
    assert.equal('photoDataUrl' in s, false);
    assert.equal('lat' in s, false);
  }
});
