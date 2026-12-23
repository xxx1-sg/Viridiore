/**
 * 测试用：把 node:sqlite 包成 Cloudflare D1 的形状。
 *
 * 为什么不用 mock：D1 就是 SQLite，用真 SQL 跑真 migrations，
 * 才能测出 ON CONFLICT、唯一索引、字符串比较排序这些东西的真实行为。
 * 这里只做接口形状的翻译，不加任何语义。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = new URL('../../worker/migrations/', import.meta.url);

export function createD1(sqlite) {
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let args = [];
      const api = {
        bind: (...a) => {
          args = a;
          return api;
        },
        all: async () => ({ results: stmt.all(...args) }),
        first: async () => stmt.get(...args) ?? null,
        run: async () => {
          const r = stmt.run(...args);
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
        }
      };
      return api;
    },
    batch: async (stmts) => Promise.all(stmts.map((s) => s.run()))
  };
}

/**
 * 起一个内存库并按顺序跑 migrations。
 * @param {...string} files 例如 '0001_init.sql', '0003_accounts.sql'
 */
export function openTestDb(...files) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of files) {
    sqlite.exec(readFileSync(fileURLToPath(new URL(file, MIGRATIONS)), 'utf8'));
  }
  return { sqlite, db: createD1(sqlite) };
}