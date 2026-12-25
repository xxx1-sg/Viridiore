/**
 * 业务 API 路由。
 *
 * 刻意不用框架：这个 Worker 一共十来个路由，为它引一个 router 库反而增加
 * 攻击面和版本负担。下面这张「路径 → 方法」的映射就是全部路由表。
 *
 *   GET    /api/v1/health              公开   存活与库连通性
 *   GET    /api/v1/mountains           公开   已上架山峰（App 拉取）
 *   POST   /api/v1/feedback            公开   匿名反馈样本上报
 *   POST   /api/v1/sightings           公开   半公开实况打卡（匿名、k-匿名聚合）
 *   GET    /api/v1/sightings           公开   某山近期实况聚合看板
 *   DELETE /api/v1/sightings/:id       令牌   作者撤回自己那条实况
 *   POST   /api/v1/account             公开   建号（返回恢复码）
 *   DELETE /api/v1/account             令牌   注销账号并删除云端轨迹
 *   POST   /api/v1/account/rotate      令牌   轮换恢复码
 *   GET    /api/v1/me                  令牌   账号概况
 *   GET    /api/v1/trails              令牌   增量拉取
 *   PUT    /api/v1/trails              令牌   批量推送
 *   DELETE /api/v1/trails/:id          令牌   删除（墓碑）
 *   GET    /api/admin/mountains        后台   含未上架
 *   POST   /api/admin/mountains        后台   新建
 *   GET    /api/admin/mountains/:id    后台   单条
 *   PUT    /api/admin/mountains/:id    后台   新建或更新
 *   DELETE /api/admin/mountains/:id    后台   软删
 *   GET    /api/admin/feedback         后台   最近样本
 *   GET    /api/admin/stats            后台   看板聚合
 */
import { jsonResponse, isOriginAllowed, preflight, safeEqual } from '../http.js';
import { ApiError } from '../errors.js';
import { dbOf } from '../db.js';
import * as mountainsApi from './mountains.js';
import * as feedbackApi from './feedback.js';
import * as sightingsApi from './sightings.js';
import * as accountsApi from './accounts.js';
import * as trailsApi from './trails.js';
import { overview } from './stats.js';

const MAX_BODY_BYTES = 64 * 1024;

function methodNotAllowed(allow) {
  const err = new ApiError('method_not_allowed', 405, `只支持 ${allow}`);
  err.allow = allow;
  return err;
}

/**
 * 后台鉴权：`Authorization: Bearer <ADMIN_TOKEN>`。
 *
 * 没配 ADMIN_TOKEN 就直接 503 关掉后台，而不是"没配就等于不设防"——
 * 漏配 secret 导致后台裸奔，是这类项目最常见的翻车方式。
 */
function requireAdmin(request, env) {
  const expected = String(env.ADMIN_TOKEN || '');
  if (!expected) {
    throw new ApiError('admin_disabled', 503, '未配置 ADMIN_TOKEN，后台接口已关闭：wrangler secret put ADMIN_TOKEN');
  }
  const got = String(request.headers.get('Authorization') || '')
    .replace(/^Bearer\s+/i, '')
    .trim();
  if (!safeEqual(got, expected)) {
    throw new ApiError('unauthorized', 401, '口令不对');
  }
}

async function readJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY_BYTES) {
    throw new ApiError('body_too_large', 413, `请求体超过 ${MAX_BODY_BYTES} 字节`);
  }
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('not an object');
    }
    return body;
  } catch {
    throw new ApiError('bad_json', 400, '请求体必须是 JSON 对象');
  }
}

async function dispatch({ request, env, db, path, url }) {
  const method = request.method;

  /* ---------------- 公开 ---------------- */

  if (path === '/api/v1/health') {
    if (method !== 'GET') throw methodNotAllowed('GET');
    const row = await db
      .prepare('SELECT COUNT(*) AS n FROM mountains WHERE deleted_at IS NULL')
      .first();
    return { data: { ok: true, mountains: row?.n ?? 0 } };
  }

  if (path === '/api/v1/mountains') {
    if (method !== 'GET') throw methodNotAllowed('GET');
    const list = await mountainsApi.listMountains(db);
    return {
      data: {
        version: 1,
        count: list.length,
        mountains: list.map(mountainsApi.toPublicMountain)
      },
      // 山峰数据变化很慢，让客户端和 CDN 都缓存一分钟，减少无效请求
      cache: 'public, max-age=60'
    };
  }

  if (path === '/api/v1/feedback') {
    if (method !== 'POST') throw methodNotAllowed('POST');
    const payload = await readJson(request);
    const result = await feedbackApi.addFeedback(db, payload);
    return { status: result.accepted ? 201 : 200, data: result };
  }

  /* ---------------- 半公开实况打卡 ---------------- */

  if (path === '/api/v1/sightings') {
    if (method === 'POST') {
      const ip = request.headers.get('CF-Connecting-IP') || '';
      if (!sightingsApi.allowSighting(ip)) {
        throw new ApiError('rate_limited', 429, '实况上报太频繁，请稍后再试');
      }
      const payload = await readJson(request);
      const result = await sightingsApi.addSighting(db, payload, env);
      return { status: result.accepted ? 201 : 200, data: result };
    }
    if (method === 'GET') {
      const data = await sightingsApi.listSightings(db, {
        mountainId: url.searchParams.get('mountainId'),
        hours: url.searchParams.get('hours'),
        env
      });
      // 聚合看板变化不快，公开缓存 30 秒，减少无效请求
      return { data, cache: 'public, max-age=30' };
    }
    throw methodNotAllowed('GET, POST');
  }

  const sightingOne = path.match(/^\/api\/v1\/sightings\/([^/]+)$/);
  if (sightingOne) {
    if (method !== 'DELETE') throw methodNotAllowed('DELETE');
    const token = request.headers.get('X-Sighting-Token') || '';
    return { data: await sightingsApi.revokeSighting(db, decodeURIComponent(sightingOne[1]), token) };
  }

  /* ---------------- 账号与轨迹同步 ---------------- */

  if (path === '/api/v1/account') {
    if (method === 'POST') {
      const ip = request.headers.get('CF-Connecting-IP') || '';
      if (!accountsApi.allowAccountCreation(ip)) {
        throw new ApiError('rate_limited', 429, '建号太频繁，请稍后再试');
      }
      const created = await accountsApi.createAccount(db);
      return {
        status: 201,
        data: {
          ...created,
          note: '这是恢复码，换设备时用它取回账号。只显示这一次，丢了找不回。'
        }
      };
    }
    if (method === 'DELETE') {
      const accountId = await accountsApi.requireAccount(db, request);
      return { data: await accountsApi.deleteAccount(db, accountId) };
    }
    throw methodNotAllowed('POST, DELETE');
  }

  if (path === '/api/v1/account/rotate') {
    if (method !== 'POST') throw methodNotAllowed('POST');
    const accountId = await accountsApi.requireAccount(db, request);
    const rotated = await accountsApi.rotateToken(db, accountId);
    return {
      data: {
        ...rotated,
        note: '旧恢复码已立即失效。请更新其它设备上的恢复码。'
      }
    };
  }

  if (path === '/api/v1/me') {
    if (method !== 'GET') throw methodNotAllowed('GET');
    const accountId = await accountsApi.requireAccount(db, request);
    return { data: await accountsApi.describeAccount(db, accountId) };
  }

  if (path === '/api/v1/trails') {
    const accountId = await accountsApi.requireAccount(db, request);
    if (method === 'GET') {
      const rows = await trailsApi.listTrails(db, accountId, url.searchParams.get('since'));
      return {
        data: { count: rows.length, trails: rows, serverTime: new Date().toISOString() }
      };
    }
    if (method === 'PUT') {
      const payload = await readJson(request);
      const items = payload.items || payload.trails || [];
      return { data: await trailsApi.upsertTrails(db, accountId, items) };
    }
    throw methodNotAllowed('GET, PUT');
  }

  const trailOne = path.match(/^\/api\/v1\/trails\/([^/]+)$/);
  if (trailOne) {
    const accountId = await accountsApi.requireAccount(db, request);
    if (method !== 'DELETE') throw methodNotAllowed('DELETE');
    return { data: await trailsApi.deleteTrail(db, accountId, decodeURIComponent(trailOne[1])) };
  }

  /* ---------------- 后台 ---------------- */

  if (path.startsWith('/api/admin/')) {
    requireAdmin(request, env);

    if (path === '/api/admin/stats') {
      if (method !== 'GET') throw methodNotAllowed('GET');
      return { data: await overview(db) };
    }

    if (path === '/api/admin/mountains') {
      if (method === 'GET') {
        const list = await mountainsApi.listMountains(db, { includeUnpublished: true });
        return { data: { count: list.length, mountains: list } };
      }
      if (method === 'POST') {
        const payload = await readJson(request);
        const created = await mountainsApi.upsertMountain(db, payload);
        return { status: 201, data: created };
      }
      throw methodNotAllowed('GET, POST');
    }

    const one = path.match(/^\/api\/admin\/mountains\/([^/]+)$/);
    if (one) {
      const id = decodeURIComponent(one[1]);
      if (method === 'GET') {
        const m = await mountainsApi.getMountain(db, id);
        if (!m) throw new ApiError('not_found', 404, `没有这座山：${id}`);
        return { data: m };
      }
      if (method === 'PUT') {
        const payload = await readJson(request);
        // 路径里的 id 是权威，避免 body 里的 id 和 URL 打架
        return { data: await mountainsApi.upsertMountain(db, { ...payload, id }) };
      }
      if (method === 'DELETE') {
        await mountainsApi.deleteMountain(db, id);
        return { data: { ok: true, id } };
      }
      throw methodNotAllowed('GET, PUT, DELETE');
    }

    if (path === '/api/admin/feedback') {
      if (method !== 'GET') throw methodNotAllowed('GET');
      const limit = url.searchParams.get('limit');
      const rows = await feedbackApi.listFeedback(db, limit);
      return { data: { count: rows.length, items: rows } };
    }

    throw new ApiError('not_found', 404, `没有这个接口：${path}`);
  }

  throw new ApiError('not_found', 404, `没有这个接口：${path}`);
}

export async function handleApi(request, env = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin') || '';
  let path = url.pathname;
  while (path.endsWith('/')) path = path.slice(0, -1);
  if (!path) path = '/';

  if (request.method === 'OPTIONS') {
    if (!isOriginAllowed(origin, env)) {
      return jsonResponse({ error: 'origin_not_allowed' }, 403, origin, env);
    }
    return preflight(origin);
  }

  if (!isOriginAllowed(origin, env)) {
    return jsonResponse({ error: 'origin_not_allowed', message: '来源不在白名单内' }, 403, origin, env);
  }

  try {
    const db = dbOf(env);
    const { status = 200, data, cache } = await dispatch({ request, env, db, path, url });
    const extra = cache ? { 'Cache-Control': cache } : {};
    return jsonResponse(data, status, origin, env, extra);
  } catch (err) {
    if (err instanceof ApiError) {
      const extra = err.allow ? { Allow: err.allow } : {};
      return jsonResponse(
        { error: err.code, message: err.message },
        err.status,
        origin,
        env,
        extra
      );
    }
    console.error('[api] 未处理异常', err);
    return jsonResponse(
      { error: 'internal_error', message: '服务器开小差了，请稍后再试' },
      500,
      origin,
      env
    );
  }
}
