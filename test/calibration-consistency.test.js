/**
 * 校准台账与代码常量的一致性测试。
 *
 * 背景：这套模型的校准参数存在两处——data/calibration.json（脚本产出）
 * 和 src/services/chase.js（线上生效）。两者靠**手工同步**，而这正是
 * 历史上"星空参数停留在 458 条样本旧值"的成因。这里把同步关系钉死：
 * 跑完 calibrate.mjs 忘了改代码，测试立刻失败。
 *
 * 运行：npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { MODE_CALIBRATION, GRADE_THRESHOLDS, GRADE_QUANTILES } from '../src/services/chase.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAL_PATH = path.resolve(HERE, '..', 'data', 'calibration.json');

const calibration = JSON.parse(readFileSync(CAL_PATH, 'utf8'));

test('data/calibration.json 结构完整', () => {
  assert.equal(calibration.kind, 'calibration');
  assert.ok(Number(calibration.samples) > 0);
  assert.ok(Array.isArray(calibration.monthsCovered));
  for (const mode of ['cloudsea', 'sunrise', 'stars']) {
    assert.ok(calibration.platt[mode], `${mode} 有 platt 参数`);
    assert.ok(Number.isFinite(calibration.platt[mode].a), `${mode} a 是数字`);
    assert.ok(Number.isFinite(calibration.platt[mode].b), `${mode} b 是数字`);
    assert.ok(Number(calibration.platt[mode].a) >= 0, `${mode} a >= 0 保持排序`);
  }
});

test('MODE_CALIBRATION 与 calibration.json 的 platt 完全一致', () => {
  for (const mode of ['cloudsea', 'sunrise', 'stars']) {
    const c = calibration.platt[mode];
    const m = MODE_CALIBRATION[mode];
    assert.ok(m, `chase.js 有 ${mode} 的校准参数`);
    assert.equal(m.a, c.a, `${mode}.a 与台账一致`);
    assert.equal(m.b, c.b, `${mode}.b 与台账一致`);
  }
});

test('GRADE_THRESHOLDS 与 calibration.json 的 gradeQuantiles 完全一致', () => {
  for (const mode of ['cloudsea', 'sunrise', 'stars']) {
    const q = calibration.gradeQuantiles[mode];
    const t = GRADE_THRESHOLDS[mode];
    assert.ok(q, `${mode} 有 gradeQuantiles`);
    assert.deepEqual(t, q, `${mode} 的分级阈值与台账一致`);
  }
});

test('分级阈值确实取自 GRADE_QUANTILES 声明的分位', () => {
  assert.deepEqual(GRADE_QUANTILES, { great: 0.85, good: 0.7, fair: 0.45, poor: 0.25 });
});

test('stale 标记与 staleModes 一致：被排除的模式必须显式标注，不能假装是新拟合', () => {
  assert.ok(Array.isArray(calibration.staleModes), '台账必须有 staleModes 字段');
  for (const mode of calibration.staleModes) {
    assert.ok(
      calibration.detail[mode]?.stale === true,
      `${mode} 在 staleModes 里，detail.${mode}.stale 必须为 true`
    );
    assert.ok(calibration.platt[mode], `${mode} 在 staleModes 里，必须沿用上一版 platt`);
  }
  // 未被标记 stale 的模式，必须给出 stale:false
  for (const mode of ['cloudsea', 'sunrise', 'stars']) {
    if (calibration.detail[mode]) {
      assert.equal(
        calibration.detail[mode].stale,
        calibration.staleModes.includes(mode),
        `${mode} 的 stale 标记应与 staleModes 一致`
      );
    }
  }
});

test('未验证维度被显式标注（逆温无法用 ERA5 归档验证）', () => {
  assert.ok(Array.isArray(calibration.unvalidated));
  assert.ok(calibration.unvalidated.includes('inv'));
});

test('月份覆盖不足 3 个时，台账必须留下护栏说明', () => {
  const months = calibration.monthsCovered.length;
  if (months < 3) {
    assert.ok(
      typeof calibration.monthsGuard === 'string' && calibration.monthsGuard.length > 0,
      '不足 3 个月时 monthsGuard 必须写明原因'
    );
  }
});