// 半公开实况打卡 · 客户端白名单与时段分桶。
// 重点是隐私边界：toPublicSighting 的输出只能有 6 个字段，坐标/照片/文字/精确时间一律丢弃。
import test from 'node:test';
import assert from 'node:assert/strict';
import { slotOfDay, toPublicSighting, publishSighting } from '../src/services/sightings.js';

test('slotOfDay：按本地时段分桶', () => {
  const at = (h) => new Date(2026, 11, 25, h, 0, 0).getTime();
  assert.equal(slotOfDay(at(6)), 'dawn');
  assert.equal(slotOfDay(at(12)), 'day');
  assert.equal(slotOfDay(at(17)), 'dusk');
  assert.equal(slotOfDay(at(23)), 'night');
  assert.equal(slotOfDay(at(2)), 'night');
});

test('toPublicSighting：只留 6 个字段，丢坐标/照片/文字/精确时间', () => {
  const pub = toPublicSighting({
    mountainId: 'wutong',
    mode: 'cloudsea',
    outcome: 1,
    date: '2026-12-25',
    slot: 'dawn',
    ts: 1730000000000,
    lat: 22.58,
    lon: 114.2,
    note: '云海很好看',
    nickname: '阿山',
    photoDataUrl: 'data:image/jpeg;base64,xxxx',
    photoId: 'ph_1'
  });
  assert.deepEqual(
    Object.keys(pub).sort(),
    ['date', 'hasPhoto', 'mode', 'mountainId', 'outcome', 'slot'].sort()
  );
  assert.equal(pub.hasPhoto, 1, '有照片只体现为 hasPhoto=1');
  for (const k of ['lat', 'lon', 'note', 'nickname', 'photoDataUrl', 'photoId', 'ts', 'id']) {
    assert.equal(k in pub, false, `不应包含 ${k}`);
  }
});

test('toPublicSighting：observed/布尔 outcome 归一为 0/1', () => {
  assert.equal(
    toPublicSighting({ mountainId: 'a', mode: 'stars', observed: true, date: '2026-12-25' }).outcome,
    1
  );
  assert.equal(
    toPublicSighting({ mountainId: 'a', mode: 'stars', observed: false, date: '2026-12-25' }).outcome,
    0
  );
});

test('toPublicSighting：非法模式 / 缺日期 → null', () => {
  assert.equal(toPublicSighting({ mountainId: 'a', mode: 'rainbow', date: '2026-12-25' }), null);
  assert.equal(toPublicSighting({ mountainId: 'a', mode: 'cloudsea', date: '2026/12/25' }), null);
  assert.equal(toPublicSighting({ mountainId: '', mode: 'cloudsea', date: '2026-12-25' }), null);
});

test('publishSighting：没有后台时直接返回 no-backend，不发请求', async () => {
  const r = await publishSighting({ mountainId: 'a', mode: 'cloudsea', outcome: 1, date: '2026-12-25' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-backend');
});
