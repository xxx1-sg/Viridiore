/**
 * Worker 入口：把三类请求分流。
 *
 *   /api/*      → 业务 API（山峰、反馈、后台）
 *   /admin*     → 后台页面（静态资源，由 admin/page.js 托管）
 *   /__health   → 代理与数据库的联合自检
 *   其余        → 和风天气代理（index.js）
 *
 * 代理和 API 各自独立，一边出问题不该把另一边带走。
 */
import { handle as handleProxy } from './index.js';
import { handleApi } from './api/router.js';
import { mountAdmin } from './admin/mount.js';

export async function route(request, env = {}, ctx = {}) {
  const { pathname } = new URL(request.url);

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return handleApi(request, env, ctx);
  }

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return mountAdmin(request, env);
  }

  return handleProxy(request, env, ctx);
}

export default {
  fetch: (request, env, ctx) => route(request, env, ctx)
};