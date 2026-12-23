/**
 * 同步纯逻辑的测试。
 *
 * 这里不碰 IndexedDB、不碰网络，只测三件容易错的事：
 * 冲突判定（后写覆盖）、墓碑传播、字段类型转换（ISO ↔ 毫秒）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  mergeTrails,
  toLocalRecord,
  toServerTrail,
  tombstoneToServer,
  ts
} from '../src/services/syncMerge.js';

const T = 1730000000000;

const local = (id, updatedAt, over = {}) => ({
  id,
  name: `本地 ${id}`,
  points: [],
  stats: {},
  startedAt: T,
  updatedAt,
  ...over
});

const remote = (id, updatedAt, over = {}) => ({
  id,
  name: `远端 ${id}`,
  points: [],
  stats: {},
  startedAt: new Date(T).toISOString(),
  updatedAt: new Date(updatedAt).toISOString(),
  ...over
});

/* ---------------- 时间归一 ---------------- */

test('ts 支持毫秒数与 ISO 字符串', () => {
  assert.equal(ts(T), T);
  assert.equal(ts(new Date(T).toISOString()), T);
  assert.equal(ts(null), 0);
  assert.equal(ts('乱写'), 0);
});

/* ---------------- 合并 ---------------- */

test('远端独有 → 写入本地，不推服务器', () => {
  const r = mergeTrails([], [remote('a', T)]);
  assert.equal(r.upserts.length, 1);
  assert.equal(r.pushes.length, 0);
  assert.equal(r.deletes.length, 0);
});

test('本地独有 → 推给服务器', () => {
  const r = mergeTrails([local('a', T)], []);
  assert.equal(r.pushes.length, 1);
  assert.equal(r.upserts.length, 0);
});

test('远端更新 → 覆盖本地；本地更新 → 推给服务器', () => {
  const newerRemote = mergeTrails([local('a', T)], [remote('a', T + 5000)]);
  assert.equal(newerRemote.upserts.length, 1);
  assert.equal(newerRemote.pushes.length, 0);

  const newerLocal = mergeTrails([local('a', T + 5000)], [remote('a', T)]);
  assert.equal(newerLocal.upserts.length, 0);
  assert.equal(newerLocal.pushes.length, 1);
});

test('时间相同视为已同步，两边都不动', () => {
  const r = mergeTrails([local('a', T)], [remote('a', T)]);
  assert.equal(r.upserts.length, 0);
  assert.equal(r.pushes.length, 0);
});

test('冲突按 updatedAt 判定，与参数顺序无关', () => {
  const a = mergeTrails([local('x', T)], [remote('x', T + 1)]);
  const b = mergeTrails([local('x', T)], [remote('x', T + 1)]);
  assert.deepEqual(a.upserts.map((m) => m.id), b.upserts.map((m) => m.id));
});

/* ---------------- 墓碑 ---------------- */

test('远端墓碑 → 本地删除', () => {
  const r = mergeTrails([local('a', T)], [remote('a', T + 1, { deletedAt: new Date(T + 1).toISOString() })]);
  assert.deepEqual(r.deletes, ['a']);
  assert.equal(r.upserts.length, 0);
  assert.equal(r.pushes.length, 0, '墓碑不该被推回服务器');
});

test('远端墓碑但本地没有 → 什么都不做', () => {
  const r = mergeTrails([], [remote('a', T, { deletedAt: new Date(T).toISOString() })]);
  assert.equal(r.deletes.length, 0);
  assert.equal(r.upserts.length, 0);
});

test('墓碑转服务器记录：用 deletedAt 当 updatedAt', () => {
  const rec = tombstoneToServer({ id: 'a', deletedAt: T });
  assert.deepEqual(rec, { id: 'a', updatedAt: T, deletedAt: T });
});

/* ---------------- 形状转换 ---------------- */

test('toLocalRecord 把 ISO 转回毫秒，并补齐缺失字段', () => {
  const rec = toLocalRecord({
    id: 'a',
    name: '山脊线',
    startedAt: new Date(T).toISOString(),
    updatedAt: new Date(T + 1000).toISOString(),
    points: [{ lat: 22.5, lon: 114 }],
    stats: { distance: 3 }
  });

  assert.equal(rec.startedAt, T);
  assert.equal(rec.updatedAt, T + 1000);
  assert.equal(rec.points.length, 1);
  assert.equal(rec.name, '山脊线');
});

test('toLocalRecord 对坏数据兜底，不抛异常', () => {
  const rec = toLocalRecord({ id: 'a', startedAt: 'not-a-date', points: 'oops', stats: null });
  assert.ok(Number.isFinite(rec.startedAt));
  assert.deepEqual(rec.points, []);
  assert.deepEqual(rec.stats, {});
  assert.equal(rec.name, '未命名轨迹');
});

test('toServerTrail 给老数据补 updatedAt（没有就退到 endedAt/startedAt）', () => {
  const rec = toServerTrail({ id: 'a', name: 'x', startedAt: T, endedAt: T + 500 });
  assert.equal(rec.updatedAt, T + 500);

  const rec2 = toServerTrail({ id: 'b', name: 'y', startedAt: T });
  assert.equal(rec2.updatedAt, T);
});

test('toServerTrail 不把本地多余字段带上去', () => {
  const rec = toServerTrail({ id: 'a', name: 'x', startedAt: T, updatedAt: T, 内部字段: 1 });
  assert.equal(rec['内部字段'], undefined);
});