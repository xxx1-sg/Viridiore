/**
 * Service Worker 生成器单元测试。
 *
 * 锁住两条曾经踩坑的设计约束：
 *  1. 离线瓦片缓存名固定，不参与构建版本轮换（否则每次更新离线地图归零）；
 *  2. 和风天气响应不被缓存（Key 在 URL query 里，缓存等于泄漏 Key）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSw } from '../scripts/generate-sw.mjs';

const source = renderSw(['./index.html', './assets/app.js'], 'deadbeef01');

test('renderSw 输出可被解析的 JS（语法校验，不执行）', () => {
  assert.doesNotThrow(() => new Function(source), '生成的 SW 源码必须语法合法');
});

test('版本号与预缓存清单正确注入', () => {
  assert.match(source, /const VERSION = 'deadbeef01';/);
  assert.match(source, /const PRECACHE = \[/);
  assert.match(source, /"\.\/index\.html"/);
  assert.match(source, /"\.\/assets\/app\.js"/);
});

test('离线瓦片缓存名固定，不带版本号', () => {
  assert.match(source, /const TILE_CACHE = 'mossy-tiles';/);
  assert.doesNotMatch(source, /mossy-tiles-/, '瓦片缓存不能绑定构建版本');
  assert.match(source, /MAX_TILES/);
});

test('activate 只清理带旧版本号的缓存，保留瓦片缓存', () => {
  assert.match(source, /k !== TILE_CACHE/);
  assert.match(source, /!k\.endsWith\(VERSION\)/);
});

test('和风响应不进缓存（Key 不落 Cache Storage）', () => {
  assert.match(source, /function isQWeather/);
  assert.match(source, /if \(isQWeather\(url\)\) return;/);
  assert.match(source, /function isOpenMeteo/);
  assert.doesNotMatch(source, /function isWeatherApi/, '旧的笼统天气判断应移除');
});

test('瓦片写入后按容量裁剪', () => {
  assert.match(source, /pruneTileCache/);
  assert.match(source, /cache\.put\(request, res\.clone\(\)\)\.then\(\(\) => pruneTileCache\(cache\)\)/);
});
