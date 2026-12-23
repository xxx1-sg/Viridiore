/**
 * 后台 API 的端到端测试。
 *
 * 不用 mock 数据库：node:sqlite 起一个内存库，把 migrations 真跑一遍，
 * 再套一层 D1 形状的适配器。SQL 方言与 D1 一致，所以这里查得出来的问题，
 * 线上也躲得掉——比如 NULL 排序、ON CONFLICT 的更新语义、唯一索引去重。
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import { handleApi } from '../worker/src/api/router.js';
import { route } from '../worker/src/app.js';

const MIGRATION = readFileSync(
  fileURLToPath(new URL('../worker/migrations/0001_init.sql', import.meta.url)),
  'utf8'
);

/** 把 node:sqlite 包成 D1 的 prepare/bind/all/first/run 形状 */
function d1Adapter(sqlite) {
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let args = [];
      const api = {
        bind: (...a) => {
          args = a;
          return api;
        },
        all: async () => ({ results: stmt.all(...args) }),
        first: async () => stmt.get(...args) ?? null,
        run: async () => {
          const r = stmt.run(...args);
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
        }
      };
      return api;
    },
    batch: async (stmts) => Promise.all(stmts.map((s) => s.run()))
  };
}

let env;

beforeEach(() => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION);
  env = { DB: d1Adapter(sqlite), ADMIN_TOKEN: 'test-token' };
});

const ORIGIN = 'app://bundle';

function req(path, { method = 'GET', body, token, origin = ORIGIN } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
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
  return { res, body, status: res.status };
}

const ADMIN = { token: 'test-token' };

const MOUNTAIN = {
  id: 'wutong',
  name: '梧桐山',
  area: '罗湖',
  elevation: 943,
  lat: 22.581,
  lon: 114.219,
  difficulty: 3,
  published: true,
  sortOrder: 1,
  payload: {
    valleyElevation: 60,
    tags: ['云海', '日出'],
    route: { distance: 11.2, ascent: 820, hours: 5.5 }
  }
};

const SAMPLE = {
  mountainId: 'wutong',
  mode: 'cloudsea',
  date: '2026-11-01',
  predicted: 80,
  observed: 1,
  source: 'live',
  ts: 1730000000000
};

/* ---------------- 鉴权 ---------------- */

test('后台接口没带口令返回 401', async () => {
  const { status, body } = await call('/api/admin/stats');
  assert.equal(status, 401);
  assert.equal(body.error, 'unauthorized');
});

test('口令不对返回 401', async () => {
  const { status } = await call('/api/admin/stats', { token: 'wrong' });
  assert.equal(status, 401);
});

test('没配 ADMIN_TOKEN 时后台整体关闭，而不是裸奔', async () => {
  env = { DB: env.DB };
  const { status, body } = await call('/api/admin/stats', ADMIN);
  assert.equal(status, 503);
  assert.equal(body.error, 'admin_disabled');
});

test('公开接口不需要口令', async () => {
  const { status } = await call('/api/v1/mountains');
  assert.equal(status, 200);
});

/* ---------------- 山峰 ---------------- */

test('新建 → 读取 → 软删', async () => {
  const created = await call('/api/admin/mountains/wutong', {
    ...ADMIN,
    method: 'PUT',
    body: MOUNTAIN
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.name, '梧桐山');
  assert.equal(created.body.published, true);

  const pub = await call('/api/v1/mountains');
  assert.equal(pub.body.count, 1);
  assert.equal(pub.body.mountains[0].id, 'wutong');
  // 公开返回不该带后台字段
  assert.equal(pub.body.mountains[0].published, undefined);
  assert.equal(pub.body.mountains[0].sortOrder, undefined);

  const del = await call('/api/admin/mountains/wutong', { ...ADMIN, method: 'DELETE' });
  assert.equal(del.status, 200);

  const after = await call('/api/v1/mountains');
  assert.equal(after.body.count, 0, '软删后不该再出现在公开列表');
});

test('未上架的山峰对公开接口不可见，但后台看得到', async () => {
  await call('/api/admin/mountains/wutong', {
    ...ADMIN,
    method: 'PUT',
    body: { ...MOUNTAIN, published: false }
  });

  const pub = await call('/api/v1/mountains');
  assert.equal(pub.body.count, 0);

  const all = await call('/api/admin/mountains', ADMIN);
  assert.equal(all.body.count, 1);
});

test('更新是 UPSERT：同一个 id 再写一次不会炸，字段被覆盖', async () => {
  await call('/api/admin/mountains/wutong', { ...ADMIN, method: 'PUT', body: MOUNTAIN });
  const second = await call('/api/admin/mountains/wutong', {
    ...ADMIN,
    method: 'PUT',
    body: { ...MOUNTAIN, name: '梧桐山（改）', elevation: 950 }
  });
  assert.equal(second.status, 200);
  assert.equal(second.body.name, '梧桐山（改）');
  assert.equal(second.body.elevation, 950);

  const list = await call('/api/admin/mountains', ADMIN);
  assert.equal(list.body.count, 1, '不该变成两条');
});

test('软删后重新写入会复活这条记录', async () => {
  await call('/api/admin/mountains/wutong', { ...ADMIN, method: 'PUT', body: MOUNTAIN });
  await call('/api/admin/mountains/wutong', { ...ADMIN, method: 'DELETE' });
  const revived = await call('/api/admin/mountains/wutong', {
    ...ADMIN,
    method: 'PUT',
    body: MOUNTAIN
  });
  assert.equal(revived.status, 200);
  const pub = await call('/api/v1/mountains');
  assert.equal(pub.body.count, 1);
});

test('删不存在的山返回 404', async () => {
  const { status } = await call('/api/admin/mountains/nope', { ...ADMIN, method: 'DELETE' });
  assert.equal(status, 404);
});

test('校验：纬度越界 / 经度越界 / 名称缺失 都是 400', async () => {
  const cases = [{ ...MOUNTAIN, lat: 120 }, { ...MOUNTAIN, lon: -999 }, { ...MOUNTAIN, name: '' }];
  for (const body of cases) {
    const res = await call('/api/admin/mountains/wutong', { ...ADMIN, method: 'PUT', body });
    assert.equal(res.status, 400, `应当拒绝：${JSON.stringify(body).slice(0, 60)}`);
  }
});

test('校验：非法 id 在路径上就被拦住（路径 id 是权威，不是 body）', async () => {
  const res = await call(`/api/admin/mountains/${encodeURIComponent('has space')}`, {
    ...ADMIN,
    method: 'PUT',
    body: MOUNTAIN
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'bad_id');
});

test('校验：附加字段过大返回 413', async () => {
  const res = await call('/api/admin/mountains/wutong', {
    ...ADMIN,
    method: 'PUT',
    body: { ...MOUNTAIN, payload: { huge: 'x'.repeat(40000) } }
  });
  assert.equal(res.status, 413);
});

test('payload 里的嵌套结构原样存回来', async () => {
  await call('/api/admin/mountains/wutong', { ...ADMIN, method: 'PUT', body: MOUNTAIN });
  const { body } = await call('/api/admin/mountains/wutong', ADMIN);
  assert.equal(body.payload, undefined, '顶层不该再出现 payload 这个包装键');
  assert.deepEqual(body.route, { distance: 11.2, ascent: 820, hours: 5.5 });
  assert.deepEqual(body.tags, ['云海', '日出']);
  assert.equal(body.valleyElevation, 60);
});

/* ---------------- 反馈样本 ---------------- */

test('反馈样本可以匿名上报', async () => {
  const res = await call('/api/v1/feedback', { method: 'POST', body: SAMPLE });
  assert.equal(res.status, 201);
  assert.equal(res.body.accepted, true);
});

test('重复上报幂等：客户端重发不会重复计数', async () => {
  await call('/api/v1/feedback', { method: 'POST', body: SAMPLE });
  const again = await call('/api/v1/feedback', { method: 'POST', body: SAMPLE });
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);

  const stats = await call('/api/admin/stats', ADMIN);
  assert.equal(stats.body.feedback.total, 1);
});

test('非法样本被拒（概率越界 / 模式不认识 / 缺日期）', async () => {
  const bad = [
    { ...SAMPLE, predicted: 140 },
    { ...SAMPLE, mode: 'rainbow' },
    { ...SAMPLE, date: '2026/11/01' },
    { ...SAMPLE, observed: 5 }
  ];
  for (const body of bad) {
    const res = await call('/api/v1/feedback', { method: 'POST', body });
    assert.equal(res.status, 400, `应当拒绝：${JSON.stringify(body)}`);
  }
});

test('匿名边界：多余字段被丢弃，不会入库', async () => {
  const res = await call('/api/v1/feedback', {
    method: 'POST',
    body: { ...SAMPLE, phone: '13800000000', lat: 22.5, lon: 114.1, nickname: '阿山' }
  });
  assert.equal(res.status, 201);

  const list = await call('/api/admin/feedback', ADMIN);
  const row = list.body.items[0];
  assert.equal(row.phone, undefined);
  assert.equal(row.nickname, undefined);
  assert.equal(row.lat, undefined);
  assert.equal(row.mountainId, 'wutong');
});

/* ---------------- 统计 ---------------- */

test('看板聚合：命中率与 Brier 分数算对', async () => {
  // (0.8-1)^2 = 0.04，(0.2-0)^2 = 0.04 → 平均 0.04
  await call('/api/v1/feedback', {
    method: 'POST',
    body: { ...SAMPLE, ts: 1 }
  });
  await call('/api/v1/feedback', {
    method: 'POST',
    body: { ...SAMPLE, predicted: 20, observed: 0, ts: 2 }
  });

  const { body } = await call('/api/admin/stats', ADMIN);
  assert.equal(body.feedback.total, 2);
  assert.equal(body.feedback.hits, 1);
  assert.equal(body.feedback.hitRate, 0.5);
  assert.ok(Math.abs(body.feedback.brier - 0.04) < 1e-9, `Brier 应为 0.04，实际 ${body.feedback.brier}`);

  const mode = body.feedback.modes.find((m) => m.mode === 'cloudsea');
  assert.equal(mode.samples, 2);
  assert.ok(Math.abs(mode.brier - 0.04) < 1e-9);
});

test('看板同时给出山峰计数', async () => {
  await call('/api/admin/mountains/wutong', { ...ADMIN, method: 'PUT', body: MOUNTAIN });
  await call('/api/admin/mountains/second', {
    ...ADMIN,
    method: 'PUT',
    body: { ...MOUNTAIN, id: 'second', name: '七娘山', published: false }
  });

  const { body } = await call('/api/admin/stats', ADMIN);
  assert.equal(body.mountains.total, 2);
  assert.equal(body.mountains.published, 1);
});

/* ---------------- 协议细节 ---------------- */

test('方法不对返回 405 并给出 Allow', async () => {
  const { res, status } = await call('/api/v1/mountains', { method: 'POST', body: {} });
  assert.equal(status, 405);
  assert.match(res.headers.get('Allow'), /GET/);
});

test('未知接口返回 404', async () => {
  const { status } = await call('/api/v1/nope');
  assert.equal(status, 404);
});

test('预检请求返回 204 且带 CORS 头', async () => {
  const res = await handleApi(req('/api/v1/feedback', { method: 'OPTIONS' }), env, {});
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(res.headers.get('Access-Control-Allow-Headers'), /Authorization/);
});

test('陌生来源被挡在 403', async () => {
  const { status } = await call('/api/v1/mountains', { origin: 'https://evil.example.com' });
  assert.equal(status, 403);
});

test('坏 JSON 返回 400 而不是 500', async () => {
  const res = await handleApi(
    new Request('https://proxy.test/api/v1/feedback', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: '{not json'
    }),
    env,
    {}
  );
  assert.equal(res.status, 400);
});

test('健康检查报告库连通性', async () => {
  const { status, body } = await call('/api/v1/health');
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.mountains, 0);
});

/* ---------------- 入口分流 ---------------- */

test('route() 把 /admin 交给后台页，把 /v7 交给代理', async () => {
  const admin = await route(new Request('https://proxy.test/admin'), env, {});
  assert.equal(admin.status, 200);
  const html = await admin.text();
  assert.match(html, /晓山青 · 后台/);

  // 没配和风 Key 时代理自己回 503，说明请求确实走到了代理分支
  const proxy = await route(new Request('https://proxy.test/v7/weather/now'), env, {});
  assert.equal(proxy.status, 503);
  assert.equal((await proxy.json()).error, 'missing_secret');
});

test('后台静态资源可达', async () => {
  const js = await route(new Request('https://proxy.test/admin/app.js'), env, {});
  assert.equal(js.status, 200);
  assert.match(js.headers.get('Content-Type'), /javascript/);
  assert.match(await js.text(), /mossy\.admin\.token/);

  const css = await route(new Request('https://proxy.test/admin/app.css'), env, {});
  assert.equal(css.status, 200);
  assert.match(css.headers.get('Content-Type'), /text\/css/);
});

test('后台页面带 CSP，且不允许内联脚本', async () => {
  const res = await route(new Request('https://proxy.test/admin'), env, {});
  const csp = res.headers.get('Content-Security-Policy');
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
});

test('后台目录下的未知路径 404', async () => {
  const res = await route(new Request('https://proxy.test/admin/nope.js'), env, {});
  assert.equal(res.status, 404);
});