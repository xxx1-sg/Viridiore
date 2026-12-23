/**
 * Worker 共用的 HTTP 小工具。
 *
 * 和风代理（index.js）与业务 API（api/）都需要同一套来源校验和 JSON 响应，
 * 所以抽出来放这里，避免两份 CORS 逻辑悄悄漂移——那种 bug 只在生产暴露，
 * 本地永远测不出来。
 */

/**
 * 默认放行的来源：
 *   - GitHub Pages 上的网页版 / OTA
 *   - Electron 的 app:// 自定义协议
 *   - Capacitor 的原生 WebView（https://localhost / capacitor://localhost）
 *   - 本地 Vite dev server
 * 自定义域名请用 ALLOWED_ORIGINS 追加，不要改这个数组。
 */
const DEFAULT_ORIGINS = [
  'https://xxx1-sg.github.io',
  'app://bundle',
  'https://localhost',
  'capacitor://localhost',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:8787'
];

export function allowedOrigins(env = {}) {
  const extra = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ORIGINS, ...extra]);
}

/**
 * 放行规则：
 *   - 没有 Origin（curl、Capacitor 原生 HTTP 插件）→ 放行
 *   - Origin 为字符串 "null"（file:// 或沙箱化文档）→ 放行
 *   - 其余必须在白名单里
 * 白名单只挡浏览器，挡不住脚本——这点在 worker/README.md 里写明了。
 */
export function isOriginAllowed(origin, env = {}) {
  if (!origin) return true;
  if (origin === 'null') return true;
  return allowedOrigins(env).has(origin);
}

export function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept, Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

/** JSON 响应；来源不合法时不回显，免得把白名单判断变成探测手段 */
export function jsonResponse(body, status, origin, env, extra = {}) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extra
  };
  if (origin && isOriginAllowed(origin, env)) Object.assign(headers, corsHeaders(origin));
  else if (!origin) Object.assign(headers, corsHeaders(''));
  return new Response(JSON.stringify(body), { status, headers });
}

export function withCors(res, origin) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders(origin))) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** 预检请求的响应 */
export function preflight(origin) {
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}

/** 补协议、去结尾斜杠；空值返回空串 */
export function normalizeBase(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  const withProto = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  let out = withProto;
  while (out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

/**
 * 定长比较，避免逐字符比较（长度不同直接返回，长度本身不算秘密）。
 * 口令校验用它，时间攻击在这类小项目里不是主要威胁，但成本几乎为零。
 */
export function safeEqual(a, b) {
  const x = String(a);
  const y = String(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}