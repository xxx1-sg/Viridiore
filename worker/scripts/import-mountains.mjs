/**
 * 把内置山峰数据（src/data/mountains.js）导成 D1 种子 SQL。
 *
 * 后台第一次上线总得先有数据，手敲十几座山的 route/travel 不现实。
 * 生成的是 `INSERT ... ON CONFLICT DO UPDATE`，重复执行不会产生重复行。
 *
 * 用法：
 *   node worker/scripts/import-mountains.mjs
 *   wrangler d1 execute viridiore --remote --file=./migrations/0002_seed_mountains.sql
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MOUNTAINS } from '../../src/data/mountains.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const OUT = path.join(ROOT, 'migrations', '0002_seed_mountains.sql');

/** SQL 字符串字面量：单引号翻倍 */
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

/** NULL 要真的写 NULL，写成 '' 会让 REAL 列存进空串 */
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? 'NULL' : String(Number(v)));

const KNOWN = new Set(['id', 'name', 'area', 'elevation', 'lat', 'lon', 'difficulty']);

const now = new Date().toISOString();
const lines = [
  '-- 由 worker/scripts/import-mountains.mjs 从 src/data/mountains.js 生成，不要手改。',
  `-- 生成时间：${now}`,
  `-- 山峰数：${MOUNTAINS.length}`,
  ''
];

MOUNTAINS.forEach((m, i) => {
  const payload = {};
  for (const [k, v] of Object.entries(m)) {
    if (!KNOWN.has(k)) payload[k] = v;
  }

  const cols = [
    q(m.id),
    q(m.name),
    m.area ? q(m.area) : 'NULL',
    num(m.elevation),
    num(m.lat),
    num(m.lon),
    num(m.difficulty),
    '1',
    String(i * 10),
    q(JSON.stringify(payload)),
    q(now)
  ];

  lines.push(
    `INSERT INTO mountains (id, name, area, elevation, lat, lon, difficulty, published, sort_order, payload, updated_at)\n` +
      `  VALUES (${cols.join(', ')})\n` +
      `  ON CONFLICT(id) DO UPDATE SET\n` +
      `    name = excluded.name, area = excluded.area, elevation = excluded.elevation,\n` +
      `    lat = excluded.lat, lon = excluded.lon, difficulty = excluded.difficulty,\n` +
      `    payload = excluded.payload, updated_at = excluded.updated_at;`
  );
});

lines.push('');
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, lines.join('\n'), 'utf8');

console.log(`[seed] 已生成 migrations/0002_seed_mountains.sql（${MOUNTAINS.length} 座山）`);