// 半公开实况打卡 · 服务端端到端（node:sqlite + 真 migrations）
// 覆盖：白名单入库、幂等、聚合 k-匿名、撤回令牌、过期剔除、限流。
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../worker/src/api/router.js';
import { resetSightingRateLimit, allowSighting } from '../worker/src/api/sightings.js';
import { openTestDb } from '../scripts/dev/d1-adapter.mjs';

let env;
let sqlite;

beforeEach(() => {
  const opened = openTestDb('0001_init.sql', '0004_sightings.sql');
  sqlite = opened.sqlite;
  env = { DB: opened.db, ADMIN_TOKEN: 'test-token', SIGHTINGS_MIN_K: '3' };
  resetSightingRateLimit();
});

const ORIGIN = 'app://bundle';

function req(path, { method = 'GET', body, ip, headers } = {}) {
  const h = { Origin: ORIGIN };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (ip) h['CF-Connecting-IP'] = ip;
  Object.assign(h, headers || {});
  return new Request(`https://proxy.test${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function call(path, opts = {}) {
  const res = await handleApi(req(path, opts), env, {});
  const text = await res.text();
  let b = null;
  try {
    b = text ? JSON.parse(text) : null;
  } catch {
    b = text;
  }
  return { status: res.status, body: b, res };
}

const S = (over = {}) => ({
  id: 'subm0001abcd',
  mountainId: 'wutong',
  mode: 'cloudsea',
  outcome: 1,
  date: '2026-12-25',
  slot: 'dawn',
  hasPhoto: 0,
  editToken: 'tok_12345678',
  ...over
});

test('实况可匿名上报', async () => {
  const r = await call('/api/v1/sightings', { method: 'POST', body: S() });
  assert.equal(r.status, 201);
  assert.equal(r.body.accepted, true);
});

test('同一 id 重发幂等：不重复计数', async () => {
  await call('/api/v1/sightings', { method: 'POST', body: S() });
  const again = await call('/api/v1/sightings', { method: 'POST', body: S() });
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);
  const n = sqlite.prepare('SELECT COUNT(*) AS n FROM sightings').get().n;
  assert.equal(n, 1);
});

test('非法字段被拒（模式 / 结果 / 日期 / 令牌）', async () => {
  const bad = [
    S({ mode: 'rainbow' }),
    S({ outcome: 5 }),
    S({ date: '2026/12/25' }),
    S({ editToken: 'short' })
  ];
  for (const body of bad) {
    const r = await call('/api/v1/sightings', { method: 'POST', body });
    assert.equal(r.status, 400, `应拒绝 ${JSON.stringify(body)}`);
  }
});

test('匿名边界：lat/lon/note/photo 不进库', async () => {
  const r = await call('/api/v1/sightings', {
    method: 'POST',
    body: S({ lat: 22.5, lon: 114.1, note: '看到了', nickname: '阿山', photoDataUrl: 'data:x' })
  });
  assert.equal(r.status, 201);
  const row = sqlite.prepare('SELECT * FROM sightings').get();
  assert.equal(row.mountain_id, 'wutong');
  for (const k of ['lat', 'lon', 'note', 'nickname', 'photoDataUrl']) {
    assert.equal(k in row, false, `表里不该有 ${k}`);
  }
});

test('聚合 k-匿名：样本不足 withheld，够了才出计数', async () => {
  await call('/api/v1/sightings', { method: 'POST', body: S({ id: 'submtest0001', outcome: 1 }) });
  await call('/api/v1/sightings', { method: 'POST', body: S({ id: 'submtest0002', outcome: 1 }) });
  let g = await call('/api/v1/sightings?mountainId=wutong&hours=72');
  assert.equal(g.status, 200);
  assert.equal(g.body.suppressed, true);
  assert.equal(g.body.total, null);
  assert.deepEqual(g.body.byMode, []);

  await call('/api/v1/sightings', { method: 'POST', body: S({ id: 'submtest0003', outcome: 0 }) });
  g = await call('/api/v1/sightings?mountainId=wutong&hours=72');
  assert.equal(g.body.suppressed, false);
  assert.equal(g.body.total, 3);
  const cs = g.body.byMode.find((m) => m.mode === 'cloudsea');
  assert.equal(cs.withheld, false);
  assert.equal(cs.saw, 2);
  assert.equal(cs.dud, 1);
});

test('撤回：令牌错 403，令牌对可删', async () => {
  await call('/api/v1/sightings', {
    method: 'POST',
    body: S({ id: 'submdel001x', editToken: 'tok_abcdefgh' })
  });
  const wrong = await call('/api/v1/sightings/submdel001x', {
    method: 'DELETE',
    headers: { 'X-Sighting-Token': 'tok_wrong____' }
  });
  assert.equal(wrong.status, 403);

  const ok = await call('/api/v1/sightings/submdel001x', {
    method: 'DELETE',
    headers: { 'X-Sighting-Token': 'tok_abcdefgh' }
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.removed, true);
  const n = sqlite.prepare('SELECT COUNT(*) AS n FROM sightings').get().n;
  assert.equal(n, 0);
});

test('过期实况被聚合剔除', async () => {
  await call('/api/v1/sightings', { method: 'POST', body: S({ id: 'submexpire01' }) });
  sqlite
    .prepare("UPDATE sightings SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = 'submexpire01'")
    .run();
  const g = await call('/api/v1/sightings?mountainId=wutong&hours=72');
  assert.equal(g.body.suppressed, true);
  assert.equal(g.body.total, null);
});

test('缺少 mountainId 的查询返回 400', async () => {
  const g = await call('/api/v1/sightings');
  assert.equal(g.status, 400);
});

test('入站限流：同一 IP 超过窗口阈值被挡', () => {
  resetSightingRateLimit();
  const ip = '203.0.113.7';
  for (let i = 0; i < 20; i += 1) assert.equal(allowSighting(ip, 1000 + i), true);
  assert.equal(allowSighting(ip, 1030), false);
});
