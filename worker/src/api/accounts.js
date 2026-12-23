/**
 * 账号：匿名令牌模型。
 *
 * 设计取舍：不要邮箱、不要密码、不要验证码。
 * 这个 App 不需要身份，只需要"这台设备和那台设备是同一个人"。
 * 所以注册就是发一个随机令牌，令牌本身就是恢复码；服务端只存 SHA-256，
 * 库被拖走也没法反推出可用令牌。
 *
 * 代价说清楚：令牌丢了就找不回账号。所以客户端必须把恢复码展示给用户，
 * 并明确提示"换设备就靠它"。
 */
import { ApiError } from '../errors.js';

const RESERVED_PREFIXES = ['acct_'];

/**
 * 建号限流：匿名注册必须防批量刷号，否则库会被灌爆。
 * 内存计数只挡单实例，和代理那边一样是"尽力而为"，
 * 真正的护栏在 Cloudflare 的 Rate Limiting 规则里。
 */
const CREATED = new Map();
const CREATE_WINDOW_MS = 60 * 60 * 1000;
const CREATE_PER_WINDOW = 5;

export function allowAccountCreation(ip, now = Date.now()) {
  if (!ip) return true;
  const w = CREATED.get(ip);
  if (!w || now >= w.resetAt) {
    CREATED.set(ip, { n: 1, resetAt: now + CREATE_WINDOW_MS });
    return true;
  }
  if (w.n >= CREATE_PER_WINDOW) return false;
  w.n += 1;
  return true;
}

export function resetAccountLimit() {
  CREATED.clear();
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 建号：返回明文 token（只此一次），库里只留哈希 */
export async function createAccount(db) {
  const token = randomHex(32);
  const id = 'acct_' + randomHex(6);
  const now = new Date().toISOString();

  await db
    .prepare('INSERT INTO accounts (id, token_hash, created_at, last_seen_at) VALUES (?,?,?,?)')
    .bind(id, await sha256Hex(token), now, now)
    .run();

  return { accountId: id, token };
}

/**
 * 从请求里解析账号。
 * 令牌比较走哈希查库，不做字符串比较，天然避免时间攻击。
 */
export async function requireAccount(db, request) {
  const raw = String(request.headers.get('Authorization') || '')
    .replace(/^Bearer\s+/i, '')
    .trim();

  if (!raw) throw new ApiError('unauthorized', 401, '缺少账号令牌');
  if (raw.startsWith('acct_')) {
    // 常见误用：把 accountId 当令牌传过来
    throw new ApiError('unauthorized', 401, '这里要传恢复码（令牌），不是账号 ID');
  }

  const row = await db
    .prepare('SELECT id FROM accounts WHERE token_hash = ?')
    .bind(await sha256Hex(raw))
    .first();

  if (!row) throw new ApiError('unauthorized', 401, '令牌无效或账号已不存在');

  // 记录活跃时间，但不做统计之外的用途
  await db
    .prepare('UPDATE accounts SET last_seen_at = ? WHERE id = ?')
    .bind(new Date().toISOString(), row.id)
    .run();

  return row.id;
}

/**
 * 轮换恢复码：生成新令牌并替换哈希，旧令牌立即失效。
 * 这是唯一能撤销泄露恢复码的办法；换设备后也可以主动刷新一次。
 */
export async function rotateToken(db, accountId) {
  const token = randomHex(32);
  const now = new Date().toISOString();
  const res = await db
    .prepare('UPDATE accounts SET token_hash = ?, last_seen_at = ? WHERE id = ?')
    .bind(await sha256Hex(token), now, accountId)
    .run();
  if (!res?.meta?.changes) throw new ApiError('not_found', 404, '账号不存在');
  return { token };
}

/**
 * 注销账号并删除云端轨迹。
 *
 * 先删轨迹再删账号：账号行没了之后令牌立即失效，残留轨迹也就无法再被访问。
 * 这个操作不可恢复；本机数据不受影响。
 */
export async function deleteAccount(db, accountId) {
  const trails = await db
    .prepare('DELETE FROM trails WHERE account_id = ?')
    .bind(accountId)
    .run();
  const account = await db
    .prepare('DELETE FROM accounts WHERE id = ?')
    .bind(accountId)
    .run();
  if (!account?.meta?.changes) throw new ApiError('not_found', 404, '账号不存在');
  return { ok: true, accountId, deletedTrails: trails?.meta?.changes ?? 0 };
}

/** 换设备时用恢复码取回账号信息（令牌本身不变，可用 rotateToken 主动轮换） */
export async function describeAccount(db, accountId) {
  const row = await db
    .prepare('SELECT id, created_at, last_seen_at FROM accounts WHERE id = ?')
    .bind(accountId)
    .first();
  if (!row) throw new ApiError('not_found', 404, '账号不存在');

  const count = await db
    .prepare('SELECT COUNT(*) AS n FROM trails WHERE account_id = ? AND deleted_at IS NULL')
    .bind(accountId)
    .first();

  return {
    accountId: row.id,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    trails: count?.n ?? 0
  };
}

export { RESERVED_PREFIXES };