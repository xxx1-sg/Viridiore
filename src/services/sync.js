/**
 * 云同步：账号 + 轨迹。
 *
 * 账号是匿名令牌模型：注册只拿到一个恢复码，没有邮箱密码。
 * 同步是「本地为主、增量对齐」：拉远端变动 → 按 updatedAt 后写覆盖 → 推本地更新。
 *
 * 为什么不是"以服务器为准"：这个 App 的核心场景是山野里没信号，
 * 本地必须随时可用。服务器只是让两台设备最终一致，不承担"唯一真相"的角色。
 */
import { trailRepo, readTombstones, clearTombstones } from '../core/store.js';
import { idb } from '../core/db.js';
import { apiBase } from './backend.js';
import { mergeTrails, toLocalRecord, toServerTrail, tombstoneToServer, ts } from './syncMerge.js';

const ACCOUNT_KEY = 'mossy.account';
const LAST_SYNC_KEY = 'mossy.account.lastSync';
const PUSH_BATCH = 50;

function readJSON(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

export function getAccount() {
  const a = readJSON(ACCOUNT_KEY);
  return a && a.token && a.accountId ? a : null;
}

export function saveAccount(account) {
  try {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  } catch {
    /* 配额满了就只在本机内存里记着，下次再说 */
  }
}

export function clearAccount() {
  try {
    localStorage.removeItem(ACCOUNT_KEY);
    localStorage.removeItem(LAST_SYNC_KEY);
  } catch {
    /* 忽略 */
  }
}

export function isSignedIn() {
  return !!getAccount();
}

export function lastSyncAt() {
  const v = Number(readJSON(LAST_SYNC_KEY) || 0);
  return Number.isFinite(v) ? v : 0;
}

async function request(path, { method = 'GET', body, token } = {}) {
  const base = apiBase();
  if (!base) throw new Error('没有配置后台地址（VITE_API_BASE）');

  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

/** 建号：返回里含 token，调用方必须把它当恢复码展示给用户 */
export async function createAccount() {
  const data = await request('/api/v1/account', { method: 'POST' });
  const account = {
    accountId: data.accountId,
    token: data.token,
    createdAt: new Date().toISOString()
  };
  saveAccount(account);
  return account;
}

/** 换设备：粘贴恢复码取回账号 */
export async function restoreAccount(token) {
  const value = String(token || '').trim();
  if (!value) throw new Error('请填恢复码');
  const me = await request('/api/v1/me', { token: value });
  const account = { accountId: me.accountId, token: value, createdAt: me.createdAt };
  saveAccount(account);
  return me;
}

/** 轮换恢复码：旧码立即失效，返回新恢复码；调用方必须展示给用户 */
export async function rotateRecoveryCode() {
  const account = getAccount();
  if (!account) throw new Error('还没有账号，先启用云同步');
  const data = await request('/api/v1/account/rotate', {
    method: 'POST',
    token: account.token
  });
  if (!data?.token) throw new Error('服务器没有返回新的恢复码');
  saveAccount({ ...account, token: data.token });
  return data;
}

/** 注销账号并删除云端轨迹；本机数据不受影响，旧恢复码立即失效 */
export async function deleteCloudAccount() {
  const account = getAccount();
  if (!account) throw new Error('还没有账号，先启用云同步');
  await request('/api/v1/account', { method: 'DELETE', token: account.token });
  clearAccount();
  return true;
}

/**
 * 同步一轮。
 * 先拉后推：先让本地看到远端的删除与更新，再把本地独有的推上去，
 * 这样同一轮里不会出现"刚推上去又被自己拉回来"的抖动。
 */
export async function syncNow() {
  const account = getAccount();
  if (!account) throw new Error('还没有账号，先启用云同步');

  const since = lastSyncAt();
  const query = since ? `?since=${encodeURIComponent(new Date(since).toISOString())}` : '';
  const pull = await request(`/api/v1/trails${query}`, { token: account.token });
  const remote = pull?.trails || [];

  const local = await trailRepo.list();
  const { upserts, deletes, pushes } = mergeTrails(local, remote);

  for (const rec of upserts) await idb.put('trails', toLocalRecord(rec));
  for (const id of deletes) await idb.remove('trails', id).catch(() => {});

  const tombstones = readTombstones();
  const items = [...pushes.map(toServerTrail), ...tombstones.map(tombstoneToServer)];

  let pushed = 0;
  for (let i = 0; i < items.length; i += PUSH_BATCH) {
    const chunk = items.slice(i, i + PUSH_BATCH);
    const r = await request('/api/v1/trails', {
      method: 'PUT',
      token: account.token,
      body: { items: chunk }
    });
    pushed += r?.applied || 0;
  }

  // 推成功了才清墓碑：失败时留着，下次继续试
  if (tombstones.length) clearTombstones(tombstones.map((t) => t.id));

  const serverTime = ts(pull?.serverTime) || Date.now();
  try {
    localStorage.setItem(LAST_SYNC_KEY, String(serverTime));
  } catch {
    /* 忽略 */
  }

  return {
    pulled: remote.length,
    upserts: upserts.length,
    deleted: deletes.length,
    pushed,
    tombstones: tombstones.length
  };
}