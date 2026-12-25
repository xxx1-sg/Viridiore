-- 半公开实况打卡（sightings）
--
-- 与 feedback（只在后台聚合、不对外）不同，实况会出现在「某山近期实况」看板上。
-- 所以它按「对外可见」的标准设计字段，宁可少存：
--   · 只存 山 / 光类型 / 看到或白跑 / 日期 / 粗时段 / 是否带照片(0/1)；
--   · **不存**坐标、精确时间、昵称、账号、设备号、照片本身、一句话原文；
--   · created_at 是服务端接收时间，只用于 72 小时聚合窗口与过期，不外泄到看板明细；
--   · edit_hash 存撤销令牌的 SHA-256（明文只在客户端），让作者能撤回自己那条；
--   · expires_at 到点后由写入时的清理任务删除——实况是"实时"信号，不长期留存。

CREATE TABLE IF NOT EXISTS sightings (
  id          TEXT PRIMARY KEY,          -- 客户端随机 submissionId，兼作幂等键（重发不重复计数）
  mountain_id TEXT NOT NULL,
  mode        TEXT NOT NULL,             -- cloudsea / sunrise / stars
  outcome     INTEGER NOT NULL,          -- 1 看到了 / 0 白跑
  date        TEXT NOT NULL,             -- YYYY-MM-DD（本地日期，粗）
  slot        TEXT NOT NULL,             -- dawn / day / dusk / night（粗时段）
  has_photo   INTEGER NOT NULL DEFAULT 0,-- 只留 0/1，绝不含照片
  edit_hash   TEXT NOT NULL,             -- 撤销令牌哈希
  created_at  TEXT NOT NULL,             -- 服务端接收时间（ISO）
  expires_at  TEXT NOT NULL              -- created_at + 保留期
);

CREATE INDEX IF NOT EXISTS idx_sightings_board ON sightings (mountain_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sightings_expire ON sightings (expires_at);
