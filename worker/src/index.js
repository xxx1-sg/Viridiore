/**
 * 晓山青 · 和风天气代理（Cloudflare Worker）
 *
 * 存在的理由只有一个：**和风的 Key 不能装进用户的机器里**。
 * 前端只拿到代理地址，Key 存在 Worker 的 secret 里，永远不下发到客户端。
 *
 * 四条设计取舍：
 *
 * 1. **透传，不改写**。上游的状态码和响应体原样返回，前端 `qweather.js` 里那套
 *    「403 Invalid Host / 401 Key 停用」的错误翻译继续生效。代理一旦开始"友好地"
 *    改写错误，前端就丢了定位线索——那套提示是踩过坑才写出来的。
 *
 * 2. **路径白名单**。只转发 App 真正用到的接口，别让它变成万能穿透。
 *
 * 3. **缓存**。天气本身几分钟才变一次，缓存能挡住重复请求，也顺手削掉一部分刷量影响。
 *    缓存键里不含 Key。
 *
 * 4. **限流是尽力而为**。isolate 内存里的计数器只能挡住单实例的突发；
 *    真正的按 IP 限流请在 Cloudflare 控制台配 Rate Limiting 规则（见 README）。
 *
 * 来源校验、CORS 与 JSON 响应已抽到 http.js，与业务 API 共用一份实现。
 */
import {
  corsHeaders,
  isOriginAllowed,
  jsonResponse,
  normalizeBase,
  withCors
} from './http.js';

const UPSTREAM_TIMEOUT = 8000;
const DEFAULT_HOST = 'https://devapi.qweather.com';

/** 上游路径白名单 + 缓存秒数 */
const ENDPOINTS = [
  { re: /^\/v7\/weather\/(?:now|24h|7d)$/, ttl: 300 },
  { re: /^\/v7\/indices\/1d$/, ttl: 1800 },
  { re: /^\/v7\/astronomy\/sun$/, ttl: 3600 },
  { re: /^\/v2\/city\/lookup$/, ttl: 86400, geo: true },
  { re: /^\/airquality\/v1\/current\/-?\d+(?:\.\d+)?\/-?\d+(?:\.\d+)?$/, ttl: 900 },
  { re: /^\/weatheralert\/v1\/current\/-?\d+(?:\.\d+)?\/-?\d+(?:\.\d+)?$/, ttl: 300 }
];

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 120;
const MAX_TRACKED = 5000;
const buckets = new Map();

class ProxyError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'ProxyError';
    this.code = code;
    this.status = status;
  }
}

export function matchEndpoint(pathname) {
  return ENDPOINTS.find((ep) => ep.re.test(pathname)) || null;
}

/**
 * GeoAPI 的落点随账号类型变（与前端 geoEndpoint() 同一套判断）：
 *   老账号 —— geoapi.qweather.com + /v2/city/lookup
 *   新账号 —— 专属 Host + /geo/v2/city/lookup（没有独立的 geo 域名）
 */
export function geoUpstream(env = {}) {
  const explicit = normalizeBase(env.QWEATHER_GEO_HOST);
  const host = normalizeBase(env.QWEATHER_HOST);
  if (explicit) return { host: explicit, path: '/v2/city/lookup' };
  if (/\.re\.qweatherapi\.com$/i.test(host)) return { host, path: '/geo/v2/city/lookup' };
  return { host: 'https://geoapi.qweather.com', path: '/v2/city/lookup' };
}

/**
 * 把客户端请求翻译成上游请求。
 * @returns {{upstreamUrl:string, cacheUrl:string, ttl:number}}
 */
export function buildUpstream(url, env = {}) {
  const ep = matchEndpoint(url.pathname);
  if (!ep) {
    throw new ProxyError('endpoint_not_allowed', 404, `不在白名单里的接口：${url.pathname}`);
  }

  const secret = String(env.QWEATHER_KEY || '').trim();
  if (!secret) {
    throw new ProxyError('missing_secret', 503, '代理没有配置 QWEATHER_KEY，请执行 wrangler secret put');
  }

  // 客户端不该传 key；传了也丢掉，绝不透传到上游日志里
  const params = new URLSearchParams(url.searchParams);
  params.delete('key');
  const search = params.toString();

  const geo = ep.geo ? geoUpstream(env) : null;
  const base = geo
    ? normalizeBase(geo.host) || DEFAULT_HOST
    : normalizeBase(env.QWEATHER_HOST) || DEFAULT_HOST;
  const path = geo ? geo.path : url.pathname;

  let target;
  try {
    target = new URL(path, base);
  } catch {
    throw new ProxyError('bad_host', 500, `QWEATHER_HOST 不是合法地址：${base}`);
  }
  target.search = search;
  target.searchParams.set('key', secret);

  // 缓存键用「客户端路径 + 客户端参数」，不含 Key，也不随上游 Host 变化
  const cacheUrl = `https://proxy.internal${url.pathname}${search ? `?${search}` : ''}`;

  return { upstreamUrl: target.toString(), cacheUrl, ttl: ep.ttl };
}

/* ---------------- 限流（尽力而为） ---------------- */

export function checkRateLimit(ip, now = Date.now()) {
  if (!ip) return true;
  const b = buckets.get(ip);
  if (!b || now >= b.resetAt) {
    if (buckets.size >= MAX_TRACKED) {
      for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
      if (buckets.size >= MAX_TRACKED) buckets.clear();
    }
    buckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (b.count >= MAX_PER_WINDOW) return false;
  b.count += 1;
  return true;
}

/** 仅测试用：清空计数器 */
export function resetRateLimitState() {
  buckets.clear();
}

/* ---------------- 主流程 ---------------- */

export async function handle(request, env = {}, ctx = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin') || '';

  if (request.method === 'OPTIONS') {
    if (!isOriginAllowed(origin, env)) {
      return jsonResponse({ error: 'origin_not_allowed' }, 403, origin, env);
    }
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  if (request.method !== 'GET') {
    return jsonResponse({ error: 'method_not_allowed' }, 405, origin, env, {
      Allow: 'GET, OPTIONS'
    });
  }

  if (!isOriginAllowed(origin, env)) {
    return jsonResponse({ error: 'origin_not_allowed', message: '来源不在白名单内' }, 403, origin, env);
  }

  // 部署后第一件事就是 curl 这个，不该被限流挡住
  if (url.pathname === '/__health') {
    return jsonResponse(
      {
        ok: true,
        key: !!String(env.QWEATHER_KEY || '').trim(),
        host: !!normalizeBase(env.QWEATHER_HOST),
        // 规则数（一条规则可能覆盖多个路径），用于确认部署的是最新代码
        rules: ENDPOINTS.length,
        db: !!env.DB
      },
      200,
      origin,
      env
    );
  }

  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!checkRateLimit(ip)) {
    return jsonResponse({ error: 'rate_limited' }, 429, origin, env, { 'Retry-After': '60' });
  }

  let plan;
  try {
    plan = buildUpstream(url, env);
  } catch (err) {
    if (err instanceof ProxyError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status, origin, env);
    }
    throw err;
  }

  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const cacheKey = new Request(plan.cacheUrl, { method: 'GET' });

  if (cache) {
    const hit = await cache.match(cacheKey).catch(() => null);
    if (hit) return withCors(hit, origin);
  }

  let upstream;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT);
    try {
      upstream = await fetch(plan.upstreamUrl, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
        cf: { cacheTtl: 0 }
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    return jsonResponse(
      {
        error: aborted ? 'upstream_timeout' : 'upstream_unreachable',
        message: aborted ? '和风响应超时' : '连不上和风天气'
      },
      aborted ? 504 : 502,
      origin,
      env
    );
  }

  const body = await upstream.arrayBuffer();
  const headers = new Headers({
    'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8'
  });
  // 错误响应不缓存：403 往往是因为 Host 配错，改完配置应当立刻生效
  headers.set('Cache-Control', upstream.ok ? `public, max-age=${plan.ttl}` : 'no-store');

  const out = new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers
  });

  if (upstream.ok && cache) {
    const put = cache.put(cacheKey, out.clone());
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
    else await put;
  }

  return withCors(out, origin);
}

export default {
  fetch: (request, env, ctx) => handle(request, env, ctx)
};

export { ProxyError, isOriginAllowed, corsHeaders };