/**
 * 客户端接入代理的回归测试：直连 / 代理两种模式的 URL 拼装与错误提示。
 *
 * config.js 在模块加载时读 localStorage，qweather.js 依赖 config 单例，
 * 所以这里给 localStorage 装一个内存实现，并在文件结束时还原——
 * test:local 会把所有测试文件塞进同一个进程，不还原会污染后面的用例。
 */
import { test, beforeEach, afterEach, after } from 'node:test';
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
const { qweather } = await import('../src/services/qweather.js');

/** 桩 fetch：记录 URL，返回预置响应 */
function stub(body, status = 200) {
  const calls = [];
  globalThis.fetch = async (input) => {
    calls.push(String(input));
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  return calls;
}

beforeEach(() => {
  // 单进程跑全部测试时，别的文件可能把全局 localStorage 换成自己的桩
  globalThis.localStorage = stubStorage;
  config.reset();
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

after(() => {
  try {
    config.reset();
  } catch {
    /* 别的测试文件可能已经还原过 localStorage */
  }
  globalThis.fetch = realFetch;
  // 只还原"自己装的那一个"：多个测试文件共用同一个进程，
  // 无脑 delete 会把别人的桩一起拆掉。
  if (globalThis.localStorage !== stubStorage) return;
  if (hadLocalStorage) globalThis.localStorage = realLocalStorage;
  else delete globalThis.localStorage;
});

const OK_NOW = { code: '200', now: { temp: '21', text: '多云' } };

test('代理模式：请求发往代理地址，且不带 key', async () => {
  const calls = stub(OK_NOW);
  config.set({ qweather: { proxy: 'https://qy.example.com' } });

  const data = await qweather.now(114.0579, 22.5431);

  assert.equal(data.now.temp, '21');
  assert.equal(calls.length, 1);
  const u = new URL(calls[0]);
  assert.equal(u.origin, 'https://qy.example.com');
  assert.equal(u.pathname, '/v7/weather/now');
  assert.equal(u.searchParams.has('key'), false, '代理模式下客户端不该带 Key');
  assert.equal(u.searchParams.get('location'), '114.0579,22.5431');
  assert.equal(u.searchParams.get('lang'), 'zh');
});

test('代理地址没写协议也能兜住', async () => {
  const calls = stub(OK_NOW);
  config.set({ qweather: { proxy: 'qy.example.com' } });

  await qweather.now(114.0579, 22.5431);
  assert.equal(new URL(calls[0]).origin, 'https://qy.example.com');
});

test('代理地址结尾带斜杠不会拼出双斜杠', async () => {
  const calls = stub(OK_NOW);
  config.set({ qweather: { proxy: 'https://qy.example.com/' } });

  await qweather.now(114.0579, 22.5431);
  assert.equal(new URL(calls[0]).pathname, '/v7/weather/now');
});

test('直连模式：打到 API Host，并带上 Key', async () => {
  const calls = stub(OK_NOW);
  config.set({
    qweather: { key: 'client-key', host: 'abcdefg.re.qweatherapi.com' }
  });

  await qweather.now(114.0579, 22.5431);

  const u = new URL(calls[0]);
  assert.equal(u.origin, 'https://abcdefg.re.qweatherapi.com');
  assert.equal(u.searchParams.get('key'), 'client-key');
});

test('同时配了代理和 Key 时，代理优先且 Key 不下发', async () => {
  const calls = stub(OK_NOW);
  config.set({
    qweather: { proxy: 'https://qy.example.com', key: 'client-key', host: 'https://abc.re.qweatherapi.com' }
  });

  await qweather.now(114.0579, 22.5431);

  const u = new URL(calls[0]);
  assert.equal(u.origin, 'https://qy.example.com');
  assert.equal(u.searchParams.has('key'), false);
});

test('代理模式下 403 Invalid Host 的提示指向 Worker，而不是设置页', async () => {
  stub({ error: { title: 'Invalid Host' } }, 403);
  config.set({ qweather: { proxy: 'https://qy.example.com' } });

  await assert.rejects(
    () => qweather.now(114.0579, 22.5431),
    (err) => {
      assert.equal(err.code, 'INVALID_HOST');
      assert.match(err.message, /Worker/);
      return true;
    }
  );
});

test('直连模式下的同类错误不甩锅给 Worker', async () => {
  stub({ error: { title: 'Invalid Host' } }, 403);
  config.set({ qweather: { key: 'k', host: 'https://abc.re.qweatherapi.com' } });

  await assert.rejects(
    () => qweather.now(114.0579, 22.5431),
    (err) => {
      assert.equal(err.code, 'INVALID_HOST');
      assert.doesNotMatch(err.message, /Worker/);
      return true;
    }
  );
});

test('城市搜索：代理模式走统一的 /v2/city/lookup', async () => {
  const calls = stub({ code: '200', location: [{ name: '深圳' }] });
  config.set({ qweather: { proxy: 'https://qy.example.com' } });

  await qweather.cityLookup('深圳');

  const u = new URL(calls[0]);
  assert.equal(u.origin, 'https://qy.example.com');
  assert.equal(u.pathname, '/v2/city/lookup');
  assert.equal(u.searchParams.has('key'), false);
});

test('城市搜索：直连专属 Host 仍走 /geo/v2（老行为不能退化）', async () => {
  const calls = stub({ code: '200', location: [] });
  config.set({ qweather: { key: 'k', host: 'https://abcdefg.re.qweatherapi.com' } });

  await qweather.cityLookup('深圳');

  const u = new URL(calls[0]);
  assert.equal(u.pathname, '/geo/v2/city/lookup', '专属 Host 没有独立 geo 域名');
  assert.equal(u.searchParams.get('key'), 'k');
});

test('未配代理也没 Key 时报 NO_KEY，不会发空请求', async () => {
  const calls = stub(OK_NOW);

  await assert.rejects(
    () => qweather.now(114.0579, 22.5431),
    (err) => err.code === 'NO_KEY'
  );
  assert.equal(calls.length, 0);
});

test('代理模式下 hasQWeather() 为真，天气链路会自动切到和风增强', () => {
  config.set({ qweather: { proxy: 'https://qy.example.com' } });
  assert.equal(config.usesProxy(), true);
  assert.equal(config.hasQWeather(), true);
  assert.match(config.weatherSource(), /代理/);
});

test('代理模式不影响空气质量与预警的路径形状', async () => {
  const calls = stub({ code: '200', indexes: [], pollutants: [], alerts: [] });
  config.set({ qweather: { proxy: 'https://qy.example.com' } });

  await qweather.air(22.5431, 114.0579);
  await qweather.warnings(22.5431, 114.0579);

  assert.equal(new URL(calls[0]).pathname, '/airquality/v1/current/22.5431/114.0579');
  assert.equal(new URL(calls[1]).pathname, '/weatheralert/v1/current/22.5431/114.0579');
});