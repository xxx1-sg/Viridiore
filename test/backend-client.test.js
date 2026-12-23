/**
 * 客户端后台接入层的测试。
 *
 * 重点不在"能不能拉到数据"，而在"拉到坏数据会不会把 App 带崩"：
 * MOUNTAINS 被追光模型、天气查询、出行档案直接读，坏一条就会崩在很远的地方。
 *
 * 注意：applyMountains 会原地替换 MOUNTAINS，而 test:local 是单进程跑全部用例，
 * 所以这里结束时必须把内置数据换回去，否则会污染 travel / chase 的断言。
 */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

const realFetch = globalThis.fetch;
const hadLocalStorage = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage');
const realLocalStorage = globalThis.localStorage;

const store = new Map();
const stubStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k)
};
globalThis.localStorage = stubStorage;

const { config } = await import('../src/config.js');
const backend = await import('../src/services/backend.js');
const { MOUNTAINS } = await import('../src/data/mountains.js');

// 记下内置数据，测试结束后换回去（保引用，只换内容）
const ORIGINAL = MOUNTAINS.map((m) => ({ ...m }));
const restoreBuiltin = () => MOUNTAINS.splice(0, MOUNTAINS.length, ...ORIGINAL.map((m) => ({ ...m })));

beforeEach(() => {
  // 单进程跑全部测试时，别的文件可能把全局 localStorage 换成自己的桩；
  // 每个用例前重新认领，保证写读落在同一个 Map 上。
  globalThis.localStorage = stubStorage;
  config.reset();
  store.clear();
  restoreBuiltin();
});

after(() => {
  globalThis.fetch = realFetch;
  restoreBuiltin();
  // 只还原"自己装的那一个"：单进程跑全部测试时，无脑 delete 会拆掉别的文件的桩
  if (globalThis.localStorage !== stubStorage) return;
  if (hadLocalStorage) globalThis.localStorage = realLocalStorage;
  else delete globalThis.localStorage;
});

const VALID = [
  { id: 'remote-a', name: '远山', lat: 22.5, lon: 114.0 },
  { id: 'remote-b', name: '另一座', lat: 22.6, lon: 114.1 }
];

function stubFetch(payload, status = 200) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options?.method || 'GET', body: options?.body });
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  return calls;
}

/* ---------------- 开关 ---------------- */

test('没配 api.base 时整体关闭', async () => {
  assert.equal(backend.hasBackend(), false);
  assert.equal(backend.apiBase(), '');
  const r = await backend.refreshMountains();
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-backend');
});

test('api.base 会补协议、去结尾斜杠', () => {
  config.set({ api: { base: 'backend.example.com/' } });
  assert.equal(backend.apiBase(), 'https://backend.example.com');
  assert.equal(config.hasBackend(), true);
});

/* ---------------- 结构校验 ---------------- */

test('合法列表通过校验', () => {
  assert.equal(backend.isValidMountainList(VALID), true);
});

test('坏数据整批拒绝：空数组 / 缺字段 / id 重复 / 坐标非法', () => {
  const bad = [
    [],
    null,
    [{ name: '没有 id', lat: 22, lon: 114 }],
    [{ id: 'a', lat: 22, lon: 114 }],
    [{ id: 'a', name: 'A', lat: 999, lon: 114 }],
    [{ id: 'a', name: 'A', lat: 22, lon: 'x' }],
    [VALID[0], { ...VALID[1], id: VALID[0].id }]
  ];
  for (const list of bad) {
    assert.equal(backend.isValidMountainList(list), false, `应当拒绝：${JSON.stringify(list)}`);
  }
});

/* ---------------- 原地替换 ---------------- */

test('applyMountains 原地替换，引用不变（十几处 import 都看得到）', () => {
  const ref = MOUNTAINS;
  const before = MOUNTAINS.length;
  assert.notEqual(before, 2);

  assert.equal(backend.applyMountains(VALID), true);
  assert.equal(MOUNTAINS, ref, '数组引用必须保持同一个');
  assert.equal(MOUNTAINS.length, 2);
  assert.equal(MOUNTAINS[0].id, 'remote-a');
});

test('applyMountains 拒绝坏数据时不动现有数据', () => {
  const before = MOUNTAINS.map((m) => m.id);
  assert.equal(backend.applyMountains([{ id: 'x' }]), false);
  assert.deepEqual(
    MOUNTAINS.map((m) => m.id),
    before
  );
});

/* ---------------- 拉取 ---------------- */

test('refreshMountains 成功时替换数据并写缓存', async () => {
  config.set({ api: { base: 'https://backend.test' } });
  const calls = stubFetch({ version: 1, count: 2, mountains: VALID });

  const r = await backend.refreshMountains();
  assert.equal(r.ok, true);
  assert.equal(r.count, 2);
  assert.equal(calls[0].url, 'https://backend.test/api/v1/mountains');
  assert.equal(MOUNTAINS[0].id, 'remote-a');
  const raw = globalThis.localStorage.getItem('mossy.mountains.remote');
  assert.ok(
    raw,
    `应当写入缓存（全局桩是否本文件的：${globalThis.localStorage === stubStorage}）`
  );
});

test('远端返回坏数据时保持内置数据不动', async () => {
  config.set({ api: { base: 'https://backend.test' } });
  stubFetch({ mountains: [{ id: 'bad', name: 'X', lat: 999, lon: 0 }] });

  const before = MOUNTAINS.length;
  const r = await backend.refreshMountains();
  assert.equal(r.ok, false);
  assert.equal(MOUNTAINS.length, before, '内置数据不该被坏数据换掉');
});

test('离线时 hydrate 用上次缓存，不阻塞启动', async () => {
  config.set({ api: { base: 'https://backend.test' } });
  // 先成功拉一次，留下缓存
  stubFetch({ mountains: VALID });
  await backend.refreshMountains();

  restoreBuiltin();
  assert.notEqual(MOUNTAINS.length, 2);

  // 再模拟离线：refresh 会失败，但缓存应当立刻生效
  globalThis.fetch = async () => {
    throw new TypeError('offline');
  };
  backend.hydrateMountains();
  assert.equal(MOUNTAINS.length, 2, '缓存应当同步套用');
  assert.equal(MOUNTAINS[0].id, 'remote-a');
});

/* ---------------- 上报 ---------------- */

test('sendFeedback 逐条上报并统计去重', async () => {
  config.set({ api: { base: 'https://backend.test' } });

  let n = 0;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method, body: options.body });
    n += 1;
    const body = n === 1 ? { accepted: true } : { accepted: false, duplicate: true };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const r = await backend.sendFeedback([
    { mountainId: 'wutong', mode: 'cloudsea', date: '2026-11-01', predicted: 80, observed: 1, ts: 1 },
    { mountainId: 'wutong', mode: 'cloudsea', date: '2026-11-01', predicted: 80, observed: 1, ts: 1 }
  ]);

  assert.equal(r.ok, true);
  assert.equal(r.accepted, 1);
  assert.equal(r.duplicate, 1);
  assert.equal(calls[0].url, 'https://backend.test/api/v1/feedback');
  assert.equal(calls[0].method, 'POST');
});

test('sendFeedback 在没配后台时直接返回，不发请求', async () => {
  globalThis.fetch = async () => {
    throw new Error('不该发请求');
  };
  const r = await backend.sendFeedback([{ mountainId: 'x' }]);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-backend');
});