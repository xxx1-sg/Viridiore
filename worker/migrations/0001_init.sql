-- 晓山青 · 后台初版表结构（Cloudflare D1 / SQLite）
--
-- 执行：
--   wrangler d1 execute viridiore --local  --file=./migrations/0001_init.sql
--   wrangler d1 execute viridiore --remote --file=./migrations/0001_init.sql

PRAGMA foreign_keys = ON;

/* ---------------- 山峰 ---------------- */

/*
 * 为什么既有列又有 payload：
 * 山峰对象在原版 src/data/mountains.js 里有 route / travel / tags 等嵌套结构，
 * 拆成列会让后台表单变成几十个输入框，也没人查得动。所以只把「需要排序、
 * 筛选、列表展示」的字段提成列，其余原样 JSON 存在 payload 里。
 * 读出时 payload 展开 + 列覆盖，形状与前端内置数据完全一致。
 */
CREATE TABLE IF NOT EXISTS mountains (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  area        TEXT,
  elevation   INTEGER,
  lat         REAL NOT NULL,
  lon         REAL NOT NULL,
  difficulty  INTEGER,
  published   INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  payload     TEXT NOT NULL DEFAULT '{}',
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_mountains_published ON mountains (published, sort_order);

/* ---------------- 反馈样本 ---------------- */

/*
 * 字段与 src/services/feedback.js 的匿名白名单严格一致：
 * 只存 mountainId / mode / date / predicted / observed / source / ts，
 * **不存设备号、账号、坐标、自由文本**。后台看到的是聚合，不是某个人。
 *
 * 唯一索引是为了幂等：客户端离线时会重发，同一 (山, 模式, 日期, ts)
 * 重复上报只记一条，靠 INSERT OR IGNORE 兜住。
 */
CREATE TABLE IF NOT EXISTS feedback (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  mountain_id TEXT NOT NULL,
  mode        TEXT NOT NULL,
  date        TEXT NOT NULL,
  predicted   INTEGER NOT NULL,
  observed    INTEGER NOT NULL,
  source      TEXT NOT NULL DEFAULT 'live',
  ts          INTEGER NOT NULL,
  received_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_dedup ON feedback (mountain_id, mode, date, ts);
CREATE INDEX IF NOT EXISTS idx_feedback_received ON feedback (received_at);
CREATE INDEX IF NOT EXISTS idx_feedback_mode ON feedback (mode, observed);