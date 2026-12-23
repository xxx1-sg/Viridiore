/**
 * 托管后台页面。
 *
 * 页面本身是空壳：拿不到 ADMIN_TOKEN 就打不开任何数据，
 * 所以这个路由不需要鉴权。真正的门在 /api/admin/* 上。
 */
import { ADMIN_HTML, ADMIN_JS, ADMIN_CSS } from './page.js';

/**
 * 后台页面的 CSP 比主应用更严：不加载任何外部资源、不许内联脚本、
 * 不许被 iframe 嵌套。后台是攻击面最小才好守的地方。
 */
const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ')
};

const ASSET_CACHE = 'public, max-age=300';

export function mountAdmin(request) {
  const { pathname } = new URL(request.url);

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD' }
    });
  }

  if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin/index.html') {
    return new Response(request.method === 'HEAD' ? null : ADMIN_HTML, { headers: HTML_HEADERS });
  }

  if (pathname === '/admin/app.js') {
    return new Response(request.method === 'HEAD' ? null : ADMIN_JS, {
      headers: {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': ASSET_CACHE,
        'X-Content-Type-Options': 'nosniff'
      }
    });
  }

  if (pathname === '/admin/app.css') {
    return new Response(request.method === 'HEAD' ? null : ADMIN_CSS, {
      headers: {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': ASSET_CACHE
      }
    });
  }

  return new Response('Not Found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}