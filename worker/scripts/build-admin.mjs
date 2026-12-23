/**
 * 把 public/admin/ 下的三个静态文件内联成 worker/src/admin/page.js。
 *
 * 为什么内联而不用 Workers Assets / 文本模块规则：
 *   这两种做法都要额外配 wrangler，装错一次就是部署失败，而失败现场
 *   （线上 404）比构建失败难查得多。内联成普通 JS 字符串没有任何配置要求，
 *   `wrangler deploy` 直接就能跑，代价只是构建多一步。
 *
 * 用法：node scripts/build-admin.mjs
 * 产物是生成的，不要手改；改了 public/admin/ 就重跑一次。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const SRC = path.join(ROOT, 'public', 'admin');
const OUT_DIR = path.join(ROOT, 'src', 'admin');
const OUT = path.join(OUT_DIR, 'page.js');

const FILES = [
  ['ADMIN_HTML', 'index.html'],
  ['ADMIN_JS', 'app.js'],
  ['ADMIN_CSS', 'app.css']
];

const BANNER = `/**
 * 后台静态资源（生成文件，不要手改）。
 * 源文件：worker/public/admin/{index.html,app.js,app.css}
 * 重新生成：node worker/scripts/build-admin.mjs
 */
`;

const parts = [BANNER];
for (const [name, file] of FILES) {
  const text = await readFile(path.join(SRC, file), 'utf8');
  // JSON.stringify 负责全部转义（引号、换行、反斜杠），生成的模块不会有语法风险
  parts.push(`export const ${name} = ${JSON.stringify(text)};\n`);
}

await mkdir(OUT_DIR, { recursive: true });
await writeFile(OUT, parts.join('\n'), 'utf8');

const size = parts.join('\n').length;
console.log(`[admin] 已生成 src/admin/page.js（${(size / 1024).toFixed(1)} KB）`);