-- 账号与轨迹同步
--
-- 账号是"匿名令牌"模型：注册只生成一个随机 token，服务端只存它的 SHA-256。
-- 没有邮箱、没有密码、没有验证码——换设备靠把 token 当恢复码粘过去。
-- 这样做的理由：这个 App 不要身份，只要"这台设备和那台设备是同一个人"。

CREATE TABLE IF NOT EXISTS accounts (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT
);

/*
 * 轨迹同步。
 *
 * (account_id, id) 是主键：同一条轨迹在不同账号下互不干扰，
 * 同一账号下重复上传只更新不新增。
 *
 * deleted_at 是墓碑：不软删的话，A 设备删掉的轨迹会被 B 设备重新上传回来。
 * 同步必须能表达"删除"，所以删除在这里是状态而不是消失。
 */
CREATE TABLE IF NOT EXISTS trails (
  account_id TEXT NOT NULL,
  id         TEXT NOT NULL,
  name       TEXT,
  started_at TEXT,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  bytes      INTEGER NOT NULL DEFAULT 0,
  payload    TEXT NOT NULL,
  PRIMARY KEY (account_id, id)
);

CREATE INDEX IF NOT EXISTS idx_trails_sync ON trails (account_id, updated_at);