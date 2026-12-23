import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearDiagnostics,
  diagnosticsReport,
  readDiagnostics,
  recordDiagnostic,
  summarizeDiagnostics
} from '../src/services/diagnostics.js';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k)
  };
}

test('诊断只保留最近 24h，并汇总成功率 / 平均耗时 / 错误摘要', () => {
  const now = 1_800_000_000_000;
  const summary = summarizeDiagnostics(
    [
      { type: 'weather', ok: true, at: now - 1000, ms: 120, detail: '缓存命中' },
      { type: 'weather', ok: false, at: now - 2000, ms: 80, detail: '网络' },
      { type: 'update', ok: true, at: now - 3000, detail: '已是最新' },
      { type: 'weather', ok: true, at: now - 25 * 3600 * 1000, ms: 999, detail: '过期' }
    ],
    now
  );

  assert.equal(summary.total, 3);
  assert.equal(summary.types.weather.total, 2);
  assert.equal(summary.types.weather.ok, 1);
  assert.equal(summary.types.weather.fail, 1);
  assert.equal(summary.types.weather.avgMs, 100);
  assert.deepEqual(summary.types.weather.details, { 缓存命中: 1, 网络: 1 });
  assert.equal(summary.types.update.ok, 1);
  assert.equal(summary.errors.length, 1);
  assert.equal(summary.errors[0].type, 'weather');
  assert.match(diagnosticsReport(summary), /天气取数/);
  assert.match(diagnosticsReport(summary), /50%/);
});

test('记录 / 读取 / 清空本机诊断', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage(),
    configurable: true,
    writable: true
  });
  try {
    clearDiagnostics();
    recordDiagnostic('weather', { ok: true, ms: 15.4, detail: '缓存命中' });
    recordDiagnostic('error', { ok: false, detail: 'boom\nnext line' });
    const events = readDiagnostics();
    assert.equal(events.length, 2);
    assert.equal(events[0].ms, 15);
    assert.equal(events[1].detail, 'boom next line');

    const summary = summarizeDiagnostics(events);
    assert.equal(summary.total, 2);
    assert.equal(summary.types.error.fail, 1);

    clearDiagnostics();
    assert.deepEqual(readDiagnostics(), []);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});
