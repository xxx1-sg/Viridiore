/**
 * 逆温模式归档交叉核验 —— windowIndexes 选窗 + modelInversionTruth 判定。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { windowIndexes, modelInversionTruth } from '../scripts/forecast/inversion.mjs';

function localTimes(startDate, hours) {
  // 逐时时间串（本地 YYYY-MM-DDTHH:mm），跨天自动进位
  const [y, m, d] = startDate.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  const out = [];
  for (let h = 0; h < hours; h += 1) {
    const t = new Date(y, m - 1, d, h, 0, 0);
    out.push(`${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:00`);
  }
  return out;
}

test('windowIndexes：日出窗前能选到逐时点', () => {
  const times = localTimes('2026-11-02', 24).map((s) => new Date(s));
  const { idx } = windowIndexes(times, '2026-11-02', 22.58, 114.2, 'cloudsea');
  assert.ok(idx.length > 0, '日出窗应包含至少一个小时');
});

test('modelInversionTruth：850 比 925 更暖 → 判为逆温', () => {
  const time = localTimes('2026-11-02', 48);
  const fill = (v) => time.map(() => v);
  const hourly = {
    time,
    temperature_2m: fill(10),
    temperature_925hPa: fill(5),
    geopotential_height_925hPa: fill(780),
    temperature_850hPa: fill(8),
    geopotential_height_850hPa: fill(1500)
  };
  const truth = modelInversionTruth(hourly, '2026-11-02', 22.58, 114.2, 'cloudsea', { z2m: 30 });
  assert.ok(truth && truth.available);
  assert.equal(truth.source, 'ecmwf_ifs025_archive');
  assert.equal(truth.absolute, true);
  assert.equal(truth.label, '逆温');
  assert.ok(Number.isFinite(truth.index));
});

test('modelInversionTruth：缺气压层 → available:false（不写假值）', () => {
  const time = localTimes('2026-11-02', 8);
  const hourly = {
    time,
    temperature_2m: time.map(() => 10),
    temperature_925hPa: time.map(() => null),
    geopotential_height_925hPa: time.map(() => null),
    temperature_850hPa: time.map(() => null),
    geopotential_height_850hPa: time.map(() => null)
  };
  const truth = modelInversionTruth(hourly, '2026-11-02', 22.58, 114.2, 'cloudsea');
  assert.equal(truth.available, false);
  assert.match(truth.reason, /缺/);
});

test('modelInversionTruth：无数据返回 null', () => {
  assert.equal(modelInversionTruth(null, '2026-11-02', 22, 114, 'stars'), null);
  assert.equal(modelInversionTruth({ time: [] }, '2026-11-02', 22, 114, 'stars'), null);
});
