/**
 * 账号与轨迹同步的端到端测试。
 *
 * 重点测三件容易出错的事：
 *   1. 令牌只以哈希入库（库被拖走也不能反推）
 *   2. 冲突按 updatedAt 判定，不按到达顺序
 *   3. 删除靠墓碑传播，不会被另一台设备"重新上传"回来
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { handleApi } from '../worker/src/api/router.js';
import { resetAccountLimit } from '../worker/src/api/accounts.js';
import { openTestDb } from '../scripts/dev/d1-adapter.mjs';

let env;
let sqlite;

beforeEach(() => {
  const opened = openTestDb('0001_init.sql', '0003_accounts.sql');
  sqlite = opened.sqlite;
  env = { DB: opened.db, ADMIN_TOKEN: 'test-token' };
  resetAccountLimit();
});

const ORIGIN = 'app://bundle';

function req(path, { method = 'GET', body, token, origin = ORIGIN, ip } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (ip) headers['CF-Connecting-IP'] = ip;
  return new Request(`https://proxy.test${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function call(path, opts = {}) {
  const res = await handleApi(req(path, opts), env, {});
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, res };
}

async function newAccount() {
  const { status, body } = await call('/api/v1/account', { method: 'POST', ip: '10.0.0.1' });
  assert.equal(status, 201);
  return body;
}

const trail = (id, over = {}) => ({
  id,
  name: `轨迹 ${id}`,
  startedAt: 1730000000000,
  updatedAt: 1730000000000,
  points: [
    { lat: 22.58, lon: 114.21, ts: 1730000000000 },
    { lat: 22.59, lon: 114.22, ts: 1730000060000 }
  ],
  stats: { distance: 1.2, ascent: 80 },
  ...over
});

/* ---------------- 账号 ---------------- */

test('建号返回令牌，库里只存哈希', async () => {
  const acct = await newAccount();
  assert.match(acct.accountId, /^acct_[0-9a-f]+$/);
  assert.match(acct.token, /^[0-9a-f]{64}$/);
  assert.notEqual(acct.token, acct.accountId);

  const row = sqlite.prepare('SELECT token_hash FROM accounts WHERE id = ?').get(acct.accountId);
  assert.ok(row.token_hash);
  assert.notEqual(row.token_hash, acct.token, '库里不该出现明文令牌');
  assert.match(row.token_hash, /^[0-9a-f]{64}$/);
});

test('没有令牌 / 令牌无效 都是 401', async () => {
  assert.equal((await call('/api/v1/trails')).status, 401);
  assert.equal((await call('/api/v1/trails', { token: 'deadbeef' })).status, 401);
});

test('把账号 ID 当令牌传会给出明确提示', async () => {
  const acct = await newAccount();
  const { status, body } = await call('/api/v1/trails', { token: acct.accountId });
  assert.equal(status, 401);
  assert.match(body.message, /恢复码/);
});

test('建号限流：同一 IP 一小时内第 6 次被挡', async () => {
  for (let i = 0; i < 5; i++) {
    const r = await call('/api/v1/account', { method: 'POST', ip: '1.2.3.4' });
    assert.equal(r.status, 201);
  }
  const blocked = await call('/api/v1/account', { method: 'POST', ip: '1.2.3.4' });
  assert.equal(blocked.status, 429);

  // 换个 IP 不受影响
  assert.equal((await call('/api/v1/account', { method: 'POST', ip: '5.6.7.8' })).status, 201);
});

test('/me 返回账号概况', async () => {
  const acct = await newAccount();
  const { status, body } = await call('/api/v1/me', { token: acct.token });
  assert.equal(status, 200);
  assert.equal(body.accountId, acct.accountId);
  assert.equal(body.trails, 0);
});

test('轮换恢复码：旧码立即失效，新码仍能取回轨迹', async () => {
  const acct = await newAccount();
  await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('t1')] }
  });

  const rotated = await call('/api/v1/account/rotate', { method: 'POST', token: acct.token });
  assert.equal(rotated.status, 200);
  assert.match(rotated.body.token, /^[0-9a-f]{64}$/);
  assert.notEqual(rotated.body.token, acct.token);

  assert.equal((await call('/api/v1/me', { token: acct.token })).status, 401);
  assert.equal((await call('/api/v1/account/rotate', { method: 'POST', token: acct.token })).status, 401);

  const me = await call('/api/v1/me', { token: rotated.body.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.accountId, acct.accountId);
  assert.equal(me.body.trails, 1);

  const row = sqlite.prepare('SELECT token_hash FROM accounts WHERE id = ?').get(acct.accountId);
  assert.notEqual(row.token_hash, acct.token);
});

test('注销账号会删除云端轨迹，旧码失效', async () => {
  const acct = await newAccount();
  await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('t1')] }
  });

  const removed = await call('/api/v1/account', { method: 'DELETE', token: acct.token });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.ok, true);
  assert.equal(removed.body.deletedTrails, 1);

  assert.equal((await call('/api/v1/me', { token: acct.token })).status, 401);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM trails').get().n, 0);
});

test('注销账号必须带令牌', async () => {
  assert.equal((await call('/api/v1/account', { method: 'DELETE' })).status, 401);
});

/* ---------------- 推送 ---------------- */

test('上传轨迹后能拉回来，字段完整', async () => {
  const acct = await newAccount();
  const put = await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('t1')] }
  });
  assert.equal(put.status, 200);
  assert.equal(put.body.applied, 1);

  const { body } = await call('/api/v1/trails', { token: acct.token });
  assert.equal(body.count, 1);
  const t = body.trails[0];
  assert.equal(t.id, 't1');
  assert.equal(t.name, '轨迹 t1');
  assert.equal(t.points.length, 2);
  assert.deepEqual(t.stats, { distance: 1.2, ascent: 80 });
});

test('同样的 updatedAt 再传一次会被跳过，不重复写入', async () => {
  const acct = await newAccount();
  await call('/api/v1/trails', { method: 'PUT', token: acct.token, body: { items: [trail('t1')] } });
  const again = await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('t1')] }
  });
  assert.equal(again.body.applied, 0);
  assert.equal(again.body.skipped, 1);
});

test('冲突按 updatedAt：新的覆盖旧的，旧的不覆盖新的', async () => {
  const acct = await newAccount();
  const base = 1730000000000;

  await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('t1', { name: '新版本', updatedAt: base + 10000 })] }
  });

  // 迟到的旧版本：不该覆盖
  const stale = await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('t1', { name: '旧版本', updatedAt: base })] }
  });
  assert.equal(stale.body.skipped, 1);

  const { body } = await call('/api/v1/trails', { token: acct.token });
  assert.equal(body.trails[0].name, '新版本');
});

/* ---------------- 增量拉取 ---------------- */

test('since 只返回之后变动的记录', async () => {
  const acct = await newAccount();
  const base = 1730000000000;

  await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('old', { updatedAt: base })] }
  });
  await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('new', { updatedAt: base + 60000 })] }
  });

  const all = await call('/api/v1/trails', { token: acct.token });
  assert.equal(all.body.count, 2);

  const since = await call(
    `/api/v1/trails?since=${encodeURIComponent(new Date(base + 1).toISOString())}`,
    { token: acct.token }
  );
  assert.equal(since.body.count, 1);
  assert.equal(since.body.trails[0].id, 'new');
});

/* ---------------- 删除墓碑 ---------------- */

test('删除生成墓碑，增量拉取能看到 deletedAt', async () => {
  const acct = await newAccount();
  await call('/api/v1/trails', { method: 'PUT', token: acct.token, body: { items: [trail('t1')] } });

  const del = await call('/api/v1/trails/t1', { method: 'DELETE', token: acct.token });
  assert.equal(del.status, 200);
  assert.ok(del.body.deletedAt);

  const { body } = await call('/api/v1/trails', { token: acct.token });
  assert.ok(body.trails[0].deletedAt, '墓碑必须能被拉取到，否则别的设备会把它传回来');

  // 再次删除已删除的 → 404
  assert.equal((await call('/api/v1/trails/t1', { method: 'DELETE', token: acct.token })).status, 404);
});

test('墓碑之后重新上传更新版本会复活', async () => {
  const acct = await newAccount();
  const base = 1730000000000;
  await call('/api/v1/trails', { method: 'PUT', token: acct.token, body: { items: [trail('t1', { updatedAt: base })] } });
  await call('/api/v1/trails/t1', { method: 'DELETE', token: acct.token });

  // 墓碑的 updated_at 是"删除那一刻"，想复活必须比它更新。
  // 顺带说明 LWW 的现实含义：客户端时钟比服务端慢，改动会被判成旧的而丢弃。
  const newer = Date.now() + 60_000;
  const revived = await call('/api/v1/trails', {
    method: 'PUT',
    token: acct.token,
    body: { items: [trail('t1', { updatedAt: newer })] }
  });
  assert.equal(revived.body.applied, 1);

  const { body } = await call('/api/v1/trails', { token: acct.token });
  assert.equal(body.trails[0].deletedAt, undefined);
});

/* ---------------- 隔离 ---------------- */

test('两个账号的数据互不可见', async () => {
  const a = await newAccount();
  const b = await call('/api/v1/account', { method: 'POST', ip: '10.0.0.2' }).then((r) => r.body);

  await call('/api/v1/trails', { method: 'PUT', token: a.token, body: { items: [trail('t1')] } });

  const listB = await call('/api/v1/trails', { token: b.token });
  assert.equal(listB.body.count, 0);

  // B 也不能删 A 的轨迹
  assert.equal((await call('/api/v1/trails/t1', { method: 'DELETE', token: b.token })).status, 404);
});

/* ---------------- 校验 ---------------- */

test('缺 updatedAt / id 非法 / 空批次 都是 400', async () => {
  const acct = await newAccount();
  const bad = [
    { items: [] },
    { items: [{ id: 't1', name: 'x' }] },
    { items: [{ id: 'has space', name: 'x', updatedAt: 1 }] }
  ];
  for (const body of bad) {
    const r = await call('/api/v1/trails', { method: 'PUT', token: acct.token, body });
    assert.equal(r.status, 400, `应当拒绝：${JSON.stringify(body).slice(0, 50)}`);
  }
});

test('单批超过 50 条被拒', async () => {
  const acct = await newAccount();
  const items = Array.from({ length: 51 }, (_, i) => trail(`t${i}`));
  const r = await call('/api/v1/trails', { method: 'PUT', token: acct.token, body: { items } });
  assert.equal(r.status, 413);
});

test('单条超过 512KB 被拒', async () => {
  const acct = await newAccount();
  const big = trail('t1', { points: [{ blob: 'x'.repeat(600 * 1024) }] });
  const r = await call('/api/v1/trails', { method: 'PUT', token: acct.token, body: { items: [big] } });
  assert.equal(r.status, 413);
});

test('只读方法：POST /trails 是 405', async () => {
  const acct = await newAccount();
  const r = await call('/api/v1/trails', { method: 'POST', token: acct.token, body: {} });
  assert.equal(r.status, 405);
});