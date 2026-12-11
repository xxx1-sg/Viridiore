/**
 * 从 README 的「更新日志」里提取指定版本的发布说明。
 *
 * 为什么需要它：release.yml 之前把 v2.6.10 的说明硬编码在 workflow 里，
 * 之后无论发哪个 tag 都会贴同一段，版本号与内容必然脱节。
 * 现在从 README 唯一的更新日志真源里取，改 README 即可，无需再动 workflow。
 *
 * 用法：
 *   node scripts/release-notes.mjs v2.6.11
 *   node scripts/release-notes.mjs 2.6.11
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const README = path.join(ROOT, 'README.md');

const raw = process.argv[2];
const tag = String(raw || '').replace(/^v/, '').trim();
if (!tag) {
  console.error('[release-notes] 用法：node scripts/release-notes.mjs <版本号>');
  process.exit(1);
}

const lines = readFileSync(README, 'utf8').split(/\r?\n/);
const startRx = new RegExp(`^###\\s+v?${tag.replace(/\./g, '\\.')}\\b`);

let i = lines.findIndex((l) => startRx.test(l));
if (i < 0) {
  console.error(`[release-notes] README 更新日志里找不到版本 ${tag}`);
  process.exit(1);
}

const headingText = lines[i].replace(/^###\s+/, '').trim();
const out = [`**${headingText}**`];

// 收集到下一个 `### ` 标题（另一版本）或 `---` 分隔为止
for (let j = i + 1; j < lines.length; j += 1) {
  if (/^###\s+/.test(lines[j]) || /^---\s*$/.test(lines[j])) break;
  out.push(lines[j]);
}

// 去掉尾部空行
while (out.length && out[out.length - 1].trim() === '') out.pop();

console.log(out.join('\n'));
