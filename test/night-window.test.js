/**
 * 夜间窗口单元测试 —— 锁住「20:00–次日 06:00」是**连续窗口**。
 *
 * 历史 bug：在单个日历日里各取 00–06 与 20–24，拼出两个不相邻的半晚，
 * 对清晨事件把"当天日出之后的晚上"当成前夜（未来信息），对星空又混入前一夜凌晨。
 * 这里用纯函数 nightWindowIndices 把口径钉死。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { nightWindowIndices } from '../src/services/openmeteo.js';

/** 构造一段逐时时间（本地），覆盖 [fromDate 00:00, toDate 23:00] */
function hourly(fromYmd, toYmd) {
  const [fy, fm, fd] = fromYmd.split('-').map(Number);
  const [ty, tm, td] = toYmd.split('-').map(Number);
  const out = [];
  const d = new Date(fy, fm - 1, fd, 0, 0, 0, 0);
  const end = new Date(ty, tm - 1, td, 23, 0, 0, 0);
  while (d <= end) {
    out.push(new Date(d));
    d.setHours(d.getHours() + 1);
  }
  return out;
}

const times = hourly('2026-11-02', '2026-11-04');

test('当晚窗口 (before:false)：D 20:00 → D+1 06:00，恰好 11 小时', () => {
  const idx = nightWindowIndices(times, '2026-11-03', { before: false });
  assert.equal(idx.length, 11, '20–23 四小时 + 次日 0–6 七小时 = 11');
  const hours = idx.map((i) => times[i].getHours());
  const days = idx.map((i) => `${times[i].getMonth() + 1}/${times[i].getDate()}`);
  // 前四小时是 11-03 的 20–23
  assert.deepEqual(hours.slice(0, 4), [20, 21, 22, 23]);
  assert.ok(days.slice(0, 4).every((d) => d === '11/3'));
  // 后七小时是 11-04 的 0–6
  assert.deepEqual(hours.slice(4), [0, 1, 2, 3, 4, 5, 6]);
  assert.ok(days.slice(4).every((d) => d === '11/4'));
});

test('清晨前夜窗口 (before:true)：D-1 20:00 → D 06:00', () => {
  const idx = nightWindowIndices(times, '2026-11-03', { before: true });
  assert.equal(idx.length, 11);
  const days = idx.map((i) => `${times[i].getMonth() + 1}/${times[i].getDate()}`);
  assert.ok(days.slice(0, 4).every((d) => d === '11/2'), '前半应是前一天傍晚');
  assert.ok(days.slice(4).every((d) => d === '11/3'), '后半应是当天凌晨');
});

test('窗口连续：不跨越 06:00–20:00 的白天时段', () => {
  const idx = nightWindowIndices(times, '2026-11-03', { before: false });
  const hours = idx.map((i) => times[i].getHours());
  assert.ok(!hours.includes(7) && !hours.includes(12) && !hours.includes(19));
  assert.ok(!hours.includes(13) && !hours.includes(18));
});

test('两种窗口不重叠、且相差一天', () => {
  const before = nightWindowIndices(times, '2026-11-03', { before: true });
  const after = nightWindowIndices(times, '2026-11-03', { before: false });
  const setA = new Set(before);
  const setB = new Set(after);
  assert.equal(setA.size, 11);
  assert.equal(setB.size, 11);
  // 前夜与当晚不应有重叠（跨越到 D+1 后，前夜的 D 0–6 与当晚的 D 20–24 不相交）
  const overlap = before.filter((i) => setB.has(i));
  assert.equal(overlap.length, 0, '两个窗口不应共享任何小时');
});

test('缺数据 / 非法输入返回空数组，不抛错', () => {
  assert.deepEqual(nightWindowIndices([], '2026-11-03'), []);
  assert.deepEqual(nightWindowIndices([null, undefined], '2026-11-03'), []);
  assert.deepEqual(nightWindowIndices(times, 'not-a-date'), []);
});
