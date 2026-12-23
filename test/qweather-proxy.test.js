import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildUpstream,
  checkRateLimit,
  resetRateLimitState,
  geoUpstream,
  isOriginAllowed,
  matchEndpoint,
  handle,
  ProxyError
} from '../worker/src/index.js';

const ENV = {
  QWEATHER_KEY: 'server-secret',
  QWEATHER_HOST: 'https://abcdefg.re.qweatherapi.com'
};

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  resetRateLimitState();
});

/** 把 fetch 换成桩，返回预置响应，并记录被请求的 URL */
function stubFetch(responder) {
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push(url);
    return responder(url);
  };
  return calls;
}

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });

/* ---------------- 路径白名单 ---------------- */

test('白名单只放行 App 真正用到的接口', () => {
  const allowed = [
    '/v7/weather/now',
    '/v7/weather/24h',
    '/v7/weather/7d',
    '/v7/indices/1d',
    '/v7/astronomy/sun',
    '/v2/city/lookup',
    '/airquality/v1/current/22.5431/114.0579',
    '/weatheralert/v1/current/-33.8688/151.2093'
  ];
  for (const p of allowed) assert.ok(matchEndpoint(p), `${p} 应该放行`);

  const blocked = [
    '/v7/weather/30d', // 更高价位的预报，别白送
    '/v7/weather/now/extra',
    '/v7/glossary',
    '/v7/tropical/storm/list',
    '/v2/city/lookup/1',
    '/airquality/v1/current/abc/114',
    '/admin'
  ];
  for (const p of blocked) assert.equal(matchEndpoint(p), null, `${p} 不该放行`);
});

/* ---------------- 上游地址拼装 ---------------- */

test('Key 由 Worker 注入，客户端传的 key 被丢弃', () => {
  const url = new URL('https://proxy.example.com/v7/weather/now?location=114,22&lang=zh&key=CLIENT_KEY');
  const plan = buildUpstream(url, ENV);

  const upstream = new URL(plan.upstreamUrl);
  assert.equal(upstream.origin, 'https://abcdefg.re.qweatherapi.com');
  assert.equal(upstream.pathname, '/v7/weather/now');
  assert.equal(upstream.searchParams.get('key'), 'server-secret');
  assert.equal(upstream.searchParams.get('location'), '114,22');
  assert.equal(upstream.searchParams.get('lang'), 'zh');
});

test('缓存键里不能出现 Key', () => {
  const url = new URL('https://proxy.example.com/v7/weather/now?location=114,22');
  const plan = buildUpstream(url, ENV);

  assert.equal(new URL(plan.cacheUrl).searchParams.has('key'), false);
  assert.ok(!plan.cacheUrl.includes('server-secret'));
});

test('不同 location 命中不同缓存键', () => {
  const a = buildUpstream(new URL('https://p.dev/v7/weather/now?location=114,22'), ENV);
  const b = buildUpstream(new URL('https://p.dev/v7/weather/now?location=114,23'), ENV);
  assert.notEqual(a.cacheUrl, b.cacheUrl);
});

test('缓存时长按接口区分：实况短、城市搜索长', () => {
  const now = buildUpstream(new URL('https://p.dev/v7/weather/now'), ENV);
  const geo = buildUpstream(new URL('https://p.dev/v2/city/lookup'), ENV);
  assert.ok(now.ttl <= 600, '实况缓存不该超过 10 分钟');
  assert.ok(geo.ttl >= 3600, '城市搜索可以缓存一天');
});

test('没配 QWEATHER_KEY 时报 503，而不是拿空 Key 去撞上游', () => {
  assert.throws(
    () => buildUpstream(new URL('https://p.dev/v7/weather/now'), { QWEATHER_HOST: 'https://a.re.qweatherapi.com' }),
    (err) => err instanceof ProxyError && err.status === 503 && err.code === 'missing_secret'
  );
});

test('白名单外的接口报 404', () => {
  assert.throws(
    () => buildUpstream(new URL('https://p.dev/v7/weather/30d'), ENV),
    (err) => err instanceof ProxyError && err.status === 404
  );
});

/* ---------------- GeoAPI 落点 ---------------- */

test('专属 Host 的 GeoAPI 走 /geo/v2 子路径', () => {
  const geo = geoUpstream(ENV);
  assert.equal(geo.host, 'https://abcdefg.re.qweatherapi.com');
  assert.equal(geo.path, '/geo/v2/city/lookup');

  const plan = buildUpstream(new URL('https://p.dev/v2/city/lookup?location=深圳'), ENV);
  assert.equal(new URL(plan.upstreamUrl).pathname, '/geo/v2/city/lookup');
});

test('显式填了 GEO_HOST 就按填的来', () => {
  const geo = geoUpstream({ QWEATHER_HOST: 'https://abcdefg.re.qweatherapi.com', QWEATHER_GEO_HOST: 'https://geo.example.com' });
  assert.equal(geo.host, 'https://geo.example.com');
  assert.equal(geo.path, '/v2/city/lookup');
});

test('老账号落回公共 geoapi 域名', () => {
  const geo = geoUpstream({ QWEATHER_HOST: 'https://devapi.qweather.com' });
  assert.equal(geo.host, 'https://geoapi.qweather.com');
});

test('Host 没写协议也能兜住', () => {
  const plan = buildUpstream(new URL('https://p.dev/v7/weather/now'), {
    QWEATHER_KEY: 'k',
    QWEATHER_HOST: 'abcdefg.re.qweatherapi.com'
  });
  assert.equal(new URL(plan.upstreamUrl).origin, 'https://abcdefg.re.qweatherapi.com');
});

/* ---------------- 来源白名单 ---------------- */

test('来源白名单放行自有端口，挡住陌生站点', () => {
  assert.equal(isOriginAllowed('https://xxx1-sg.github.io', {}), true);
  assert.equal(isOriginAllowed('app://bundle', {}), true);
  assert.equal(isOriginAllowed('https://localhost', {}), true);
  assert.equal(isOriginAllowed('https://evil.example.com', {}), false);

  // 自定义域名靠环境变量追加
  assert.equal(isOriginAllowed('https://qy.example.com', { ALLOWED_ORIGINS: 'https://qy.example.com' }), true);
});

test('没有 Origin 的请求放行（原生 HTTP 插件不发 Origin）', () => {
  assert.equal(isOriginAllowed('', {}), true);
  assert.equal(isOriginAllowed('null', {}), true);
});

/* ---------------- 限流 ---------------- */

test('同一 IP 一分钟内第 121 次被挡，窗口过后恢复', () => {
  resetRateLimitState();
  const ip = '203.0.113.7';
  let allowed = 0;
  for (let i = 0; i < 200; i++) if (checkRateLimit(ip, 1_000)) allowed += 1;
  assert.equal(allowed, 120);

  // 另一个 IP 不受影响
  assert.equal(checkRateLimit('198.51.100.1', 1_000), true);
  // 窗口翻篇后恢复
  assert.equal(checkRateLimit(ip, 1_000 + 60_001), true);
});

/* ---------------- 端到端 ---------------- */

test('OPTIONS 预检返回 204 并带 CORS 头', async () => {
  const res = await handle(
    new Request('https://p.dev/v7/weather/now', {
      method: 'OPTIONS',
      headers: { Origin: 'app://bundle' }
    }),
    ENV,
    {}
  );
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'app://bundle');
  assert.match(res.headers.get('Access-Control-Allow-Methods'), /GET/);
});

test('陌生来源的预检被拒', async () => {
  const res = await handle(
    new Request('https://p.dev/v7/weather/now', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' }
    }),
    ENV,
    {}
  );
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null, '不该回显不合法来源');
});

test('只有 GET 能用', async () => {
  const res = await handle(new Request('https://p.dev/v7/weather/now', { method: 'POST' }), ENV, {});
  assert.equal(res.status, 405);
});

test('健康检查不暴露 Key 本身', async () => {
  const res = await handle(new Request('https://p.dev/__health'), ENV, {});
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.key, true);
  assert.ok(!JSON.stringify(body).includes('server-secret'));
});

test('正常请求透传上游 body，并补上 CORS', async () => {
  const calls = stubFetch(async () =>
    jsonResponse({ code: '200', now: { temp: '21', text: '多云' } })
  );

  const res = await handle(
    new Request('https://p.dev/v7/weather/now?location=114.0579,22.5431&lang=zh', {
      headers: { Origin: 'https://xxx1-sg.github.io' }
    }),
    ENV,
    {}
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://xxx1-sg.github.io');
  assert.match(res.headers.get('Cache-Control'), /max-age=300/);

  const body = await res.json();
  assert.equal(body.code, '200');
  assert.equal(body.now.text, '多云');

  // 打出去的是上游地址，且带了服务端 Key
  assert.equal(calls.length, 1);
  const upstream = new URL(calls[0]);
  assert.equal(upstream.origin, 'https://abcdefg.re.qweatherapi.com');
  assert.equal(upstream.searchParams.get('key'), 'server-secret');
});

test('上游错误原样透传，不翻译、不吞掉', async () => {
  stubFetch(async () => jsonResponse({ error: { title: 'Invalid Host' } }, 403));

  const res = await handle(
    new Request('https://p.dev/v7/weather/now?location=114,22', { headers: { Origin: 'app://bundle' } }),
    ENV,
    {}
  );

  assert.equal(res.status, 403, '状态码必须保留，前端靠它区分 Invalid Host');
  assert.equal(res.headers.get('Cache-Control'), 'no-store', '错误响应不该被缓存');
  assert.equal((await res.json()).error.title, 'Invalid Host');
});

test('上游连不上时返回 502，语义明确', async () => {
  stubFetch(async () => {
    throw new TypeError('network down');
  });

  const res = await handle(new Request('https://p.dev/v7/weather/now'), ENV, {});
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'upstream_unreachable');
});

test('没配 Key 时代理自己回 503，不去打上游', async () => {
  const calls = stubFetch(async () => jsonResponse({}));
  const res = await handle(new Request('https://p.dev/v7/weather/now'), { QWEATHER_HOST: ENV.QWEATHER_HOST }, {});
  assert.equal(res.status, 503);
  assert.equal(calls.length, 0);
});