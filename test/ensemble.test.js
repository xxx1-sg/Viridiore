/**
 * ensemble.js 单元测试：分歧计算 + 模式数据解析。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ensembleSpread, buildEnsembleDays } from '../src/services/ensemble.js';

test('ensembleSpread：按逐日计算最小/最大/分歧与标签', () => {
  const spread = ensembleSpread([
    [10, 20, 30],
    [15, 25, 40],
    [5, 15, 20]
  ]);
  assert.equal(spread.length, 3);
  assert.deepEqual(
    spread.map((s) => [s.min, s.max, s.spread]),
    [
      [5, 15, 10],
      [15, 25, 10],
      [20, 40, 20]
    ]
  );
  assert.equal(spread[0].label, '分歧中');
  assert.equal(spread[2].label, '分歧大');
});

test('ensembleSpread：缺数据日返回无数据标签', () => {
  const spread = ensembleSpread([[null], [null]]);
  assert.equal(spread[0].min, null);
  assert.equal(spread[0].label, '无数据');
});

function makeForecast() {
  const times = [];
  const start = new Date(2026, 7, 11, 0, 0, 0);
  for (let i = 0; i < 72; i++) {
    const d = new Date(start.getTime() + i * 3600000);
    const p = (n) => String(n).padStart(2, '0');
    times.push(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:00`);
  }
  const n = times.length;
  const fill = (v) => Array.from({ length: n }, () => v);
  return {
    elevation: 800,
    hourly: {
      time: times,
      temperature_2m: fill(24),
      relative_humidity_2m: fill(80),
      dew_point_2m: fill(21),
      precipitation: fill(0),
      precipitation_probability: fill(5),
      cloud_cover: fill(60),
      cloud_cover_low: fill(50),
      cloud_cover_mid: fill(40),
      cloud_cover_high: fill(20),
      wind_speed_10m: fill(3),
      temperature_925hPa: fill(18),
      relative_humidity_925hPa: fill(70),
      geopotential_height_925hPa: fill(780),
      temperature_850hPa: fill(12),
      relative_humidity_850hPa: fill(70),
      geopotential_height_850hPa: fill(1500),
      wind_speed_850hPa: fill(6)
    },
    daily: {
      time: ['2026-08-12'],
      sunrise: ['2026-08-12T05:50'],
      temperature_2m_max: [28],
      temperature_2m_min: [22],
      precipitation_sum: [0],
      precipitation_probability_max: [5],
      wind_speed_10m_max: [3],
      weather_code: [104]
    }
  };
}

test('buildEnsembleDays：解析出带层结的日对象', () => {
  const days = buildEnsembleDays(makeForecast());
  assert.equal(days.length, 1);
  const d = days[0];
  assert.equal(d.date, '2026-08-12');
  assert.ok(Number.isFinite(d.soundings.t2m));
  assert.equal(d.soundings.stationElevation, 800);
  assert.ok(Number.isFinite(d.soundings.cloudLow));
});
