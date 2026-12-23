/**
 * 发版前的一致性检查。
 *
 * 版本号只有一个真源：package.json。README 的徽章、更新日志和发布说明都从它派生。
 * 这个脚本不修改任何文件，只负责在发版 / CI 时尽早失败，避免出现
 * “产物是 2.6.12、Release tag 和说明却是 2.6.11”这种静默错位。
 *
 * 用法：node scripts/check-release.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version || '').trim();
const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const errors = [];

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  errors.push(`package.json version 不是合法 semver：${version || '(空)'}`);
}

if (!readme.includes(`version-${version}-`)) {
  errors.push(`README 顶部版本徽章不是 ${version}`);
}

const changelogRe = new RegExp(`^###\\s+v?${version.replace(/\./g, '\\.')}\\b`, 'm');
if (!changelogRe.test(readme)) {
  errors.push(`README 更新日志缺少 ### v${version} 小节`);
}

// 原生工程也各自带版本号，发布前必须与 package.json 对齐。
const semverParts = version.split('-')[0].split('.').map(Number);
const expectedCode = semverParts[0] * 10000 + semverParts[1] * 100 + semverParts[2];
const androidBuild = readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle'), 'utf8');
const androidName = androidBuild.match(/versionName\s+"([^"]+)"/)?.[1];
const androidCode = Number(androidBuild.match(/versionCode\s+(\d+)/)?.[1]);
if (androidName !== version) errors.push(`Android versionName 是 ${androidName}，应为 ${version}`);
if (androidCode !== expectedCode)
  errors.push(`Android versionCode 是 ${androidCode}，应为 ${expectedCode}`);

const iosProject = readFileSync(
  path.join(ROOT, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj'),
  'utf8'
);
const iosNames = [...iosProject.matchAll(/MARKETING_VERSION\s*=\s*([^;]+);/g)].map((m) => m[1].trim());
const iosCodes = [...iosProject.matchAll(/CURRENT_PROJECT_VERSION\s*=\s*([^;]+);/g)].map((m) =>
  Number(m[1].trim())
);
if (!iosNames.length || iosNames.some((n) => n !== version))
  errors.push(`iOS MARKETING_VERSION 未与 ${version} 对齐`);
if (!iosCodes.length || iosCodes.some((n) => n !== expectedCode))
  errors.push(`iOS CURRENT_PROJECT_VERSION 应为 ${expectedCode}`);

// 发布说明是发布工作流真正上传的正文，顺手验证它确实能取出内容。
const lines = readme.split(/\r?\n/);
const start = lines.findIndex((line) => changelogRe.test(line));
if (start >= 0) {
  let bodyLines = 0;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^###\s+/.test(lines[i]) || /^---\s*$/.test(lines[i])) break;
    if (lines[i].trim()) bodyLines += 1;
  }
  if (bodyLines === 0) errors.push(`README v${version} 更新日志没有正文`);
}

if (errors.length) {
  console.error('[check-release] 版本一致性检查失败：');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`[check-release] OK：版本 ${version}，徽章与更新日志一致。`);
