/**
 * route.js 单元测试：点到折线距离与折线长度。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineMeters,
  distanceToPolyline,
  polylineLengthMeters
} from '../src/services/route.js';

test('haversineMeters：0.01° 纬度约 1.11 km', () => {
  const d = haversineMeters(22.0, 114.0, 22.01, 114.0);
  assert.ok(Math.abs(d - 1111) < 20, `实际 ${d}`);
});

test('distanceToPolyline：正好落在折线顶点上约为 0', () => {
  const line = [
    { lat: 22.0, lon: 114.0 },
    { lat: 22.0, lon: 114.01 }
  ];
  const d = distanceToPolyline(22.0, 114.005, line);
  assert.ok(d < 1, `实际 ${d}`);
});

test('distanceToPolyline：偏离约 100 m 的点', () => {
  const line = [
    { lat: 22.0, lon: 114.0 },
    { lat: 22.0, lon: 114.02 }
  ];
  // 纬度 +0.0009° ≈ 100 m
  const d = distanceToPolyline(22.0009, 114.01, line);
  assert.ok(d > 90 && d < 115, `实际 ${d}`);
});

test('distanceToPolyline：空折线返回 Infinity', () => {
  assert.equal(distanceToPolyline(22, 114, []), Infinity);
});

test('polylineLengthMeters：累计两点距离', () => {
  const line = [
    { lat: 22.0, lon: 114.0 },
    { lat: 22.0, lon: 114.01 }
  ];
  const len = polylineLengthMeters(line);
  assert.ok(Math.abs(len - 1030) < 40, `实际 ${len}`);
});
