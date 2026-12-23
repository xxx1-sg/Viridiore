import test from 'node:test';
import assert from 'node:assert/strict';

import { parseIntent, describeIntent } from '../src/services/intent.js';
import { toneFromProbability, verdictForMode } from '../src/services/chase.js';

test('parseWhen：「明早」解析成明天，并写进回执', () => {
  const intent = parseIntent('明早能看云海吗');
  assert.ok(intent.constraints.when instanceof Date, 'when 应该是 Date');
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((intent.constraints.when - today) / 86400000);
  assert.equal(diff, 1);
  assert.equal(intent.constraints.whenLabel, '明天');
  assert.ok(intent.understood.includes('明天'), '回执里要出现「明天」');
  assert.match(describeIntent(intent), /明天/);
});

test('parseWhen：「周六」指下一个周六（今天就是周六时也不返回今天）', () => {
  const intent = parseIntent('周六带 6 岁孩子，2 小时能来回');
  assert.equal(intent.constraints.whenLabel, '周六');
  const day = intent.constraints.when.getDay();
  assert.equal(day, 6);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  assert.ok(intent.constraints.when > today, '不能是今天');
});

test('parseWhen：没写日期就不瞎猜', () => {
  const intent = parseIntent('想看云海，两小时能来回');
  assert.equal(intent.constraints.when, null);
  assert.equal(intent.constraints.whenLabel, '');
});

test('toneFromProbability：低概率不再拿「值得去」的高档配色', () => {
  assert.equal(toneFromProbability(6), 'bad');
  assert.equal(toneFromProbability(15), 'bad');
  assert.equal(toneFromProbability(22), 'poor');
  assert.equal(toneFromProbability(40), 'fair');
  assert.equal(toneFromProbability(87), 'great');
});

test('verdictForMode：大数字旁边的措辞必须是绝对概率', () => {
  assert.equal(verdictForMode('cloudsea', 6), '不值得专程跑一趟');
  assert.equal(verdictForMode('stars', 27), '机会不大');
  assert.equal(verdictForMode('sunrise', 87), '大概率能看到');
});