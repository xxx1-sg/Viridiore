/**
 * astronomy.js 单元测试：银河核心高度、流星雨、光污染粗估。
 * 几何/历法问题应可手算复核，这里钉住关键量级。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gmst,
  localSiderealTime,
  altAz,
  galacticCenter,
  activeMeteorShowers,
  estimateLightPollution,
  moonInterference,
  astroSummary
} from '../src/services/astronomy.js';

test('gmst：J2000 历元（2000-01-01T12:00Z）约为 280.46°', () => {
  const g = gmst(new Date(Date.UTC(2000, 0, 1, 12, 0, 0)));
  assert.ok(Math.abs(g - 280.46) < 1.5, `实际 ${g}`);
});

test('localSiderealTime：随经度东移而增大', () => {
  const d = new Date(Date.UTC(2026, 5, 1, 16, 0, 0));
  const a = localSiderealTime(d, 114);
  const b = localSiderealTime(d, 120);
  let diff = (b - a + 360) % 360;
  assert.ok(Math.abs(diff - 6) < 0.001, `东经差 6° 应使恒星时差 6°，实际 ${diff}`);
});

test('altAz：天顶位置高度角约 90°', () => {
  const lst = 123;
  const lat = 22.5;
  const { alt } = altAz(lst, lat, lst, lat); // 时角 0，赤纬=纬度 → 过天顶
  assert.ok(Math.abs(alt - 90) < 0.01, `实际 ${alt}`);
});

test('galacticCenter：华南银河核心中天高度约 38°，落在合理区间', () => {
  const gc = galacticCenter(new Date(2026, 6, 15), 22.58, 114.2);
  assert.ok(gc.maxAlt > 30 && gc.maxAlt < 45, `实际 ${gc.maxAlt}`);
  assert.equal(gc.visible, true);
  assert.ok(gc.maxAltTime instanceof Date);
});

test('activeMeteorShowers：英仙座（8/12）与双子座（12/14）应被识别', () => {
  const aug = activeMeteorShowers(new Date(2026, 7, 12), 22.58, 114.2);
  assert.ok(aug.some((s) => s.name.includes('英仙')));
  const dec = activeMeteorShowers(new Date(2026, 11, 14), 22.58, 114.2);
  assert.ok(dec.some((s) => s.name.includes('双子')));
});

test('estimateLightPollution：市中心更亮、远郊更暗', () => {
  const city = estimateLightPollution(22.5431, 114.0579);
  assert.equal(city.bortle, 8);
  const remote = estimateLightPollution(23.635, 113.86); // 南昆山
  assert.ok(remote.bortle <= 5, `实际 ${remote.bortle}`);
  assert.ok(remote.distanceKm > city.distanceKm);
});

test('moonInterference：满月为强干扰', () => {
  assert.equal(moonInterference(0).level, 'none');
  assert.equal(moonInterference(0.95).level, 'high');
});

test('astroSummary：返回结构化摘要，score 在 0–100', () => {
  const s = astroSummary({
    date: new Date(2026, 6, 15),
    lat: 22.58,
    lon: 114.2,
    moonIllum: 0.1,
    cloudCover: 20
  });
  assert.ok(s.galactic && s.light && s.moon);
  assert.ok(s.score >= 0 && s.score <= 100);
  assert.equal(typeof s.verdict, 'string');
});
