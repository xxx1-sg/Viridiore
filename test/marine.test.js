/**
 * marine.js 单元测试：海况解析与海岸山判定。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMarine,
  waveLevel,
  marineDirLabel,
  isCoastalMountain
} from '../src/services/marine.js';

test('parseMarine：缺数据 / 全空浪高返回 null', () => {
  assert.equal(parseMarine(null), null);
  assert.equal(
    parseMarine({
      hourly: { time: ['2026-08-12T00:00'], wave_height: [null] }
    }),
    null
  );
});

test('parseMarine：正常数据解析出当前与逐时', () => {
  const data = parseMarine({
    hourly: {
      time: ['2026-08-12T00:00', '2026-08-12T01:00'],
      wave_height: [0.6, 0.9],
      wave_period: [6, 7],
      wave_direction: [90, 100],
      wind_wave_height: [0.4, 0.5],
      sea_surface_temperature: [27.5, 27.6]
    },
    daily: {
      time: ['2026-08-12'],
      wave_height_max: [1.2],
      wave_direction_dominant: [95]
    }
  });
  assert.ok(data);
  assert.equal(typeof data.now.height, 'number');
  assert.equal(data.now.level, waveLevel(data.now.height));
  assert.equal(data.now.direction, marineDirLabel(90));
  assert.equal(data.hourly.length, 2);
  assert.equal(data.dailyMax[0].maxHeight, 1.2);
});

test('waveLevel / marineDirLabel：映射正确', () => {
  assert.equal(waveLevel(0.1), '平静');
  assert.equal(waveLevel(3), '巨浪');
  assert.equal(marineDirLabel(90), '东向');
  assert.equal(marineDirLabel(180), '南向');
});

test('isCoastalMountain：海景标签才算海岸山', () => {
  assert.equal(isCoastalMountain({ tags: ['海景', '日出'] }), true);
  assert.equal(isCoastalMountain({ tags: ['云海', '日出'] }), false);
  assert.equal(isCoastalMountain({}), false);
});
