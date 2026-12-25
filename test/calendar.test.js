/**
 * calendar.js 单元测试：.ics 时间格式、转义、结构、折行。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  icsDateUTC,
  icsDateLocal,
  escapeIcsText,
  buildIcs
} from '../src/services/calendar.js';

test('icsDateUTC：输出 YYYYMMDDTHHMMSSZ', () => {
  assert.equal(icsDateUTC(new Date(Date.UTC(2026, 11, 20, 21, 30, 0))), '20261220T213000Z');
});

test('icsDateLocal：输出本地浮动时间', () => {
  assert.equal(icsDateLocal(new Date(2026, 11, 20, 5, 10, 0)), '20261220T051000');
});

test('escapeIcsText：转义分号、逗号、换行、反斜杠', () => {
  assert.equal(escapeIcsText('a;b,c\nd\\e'), 'a\\;b\\,c\\nd\\\\e');
});

test('buildIcs：含 VEVENT / DTSTART / VALARM 且用 CRLF', () => {
  const ics = buildIcs([
    {
      title: '晓山青 · 梧桐山 云海',
      description: '云海概率 20%',
      location: '梧桐山',
      start: new Date(2026, 11, 20, 5, 10, 0),
      end: new Date(2026, 11, 20, 9, 0, 0),
      alarmMinutesBefore: 30
    }
  ]);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('BEGIN:VEVENT'));
  assert.ok(ics.includes('DTSTART:20261220T051000'));
  assert.ok(ics.includes('DTEND:20261220T090000'));
  assert.ok(ics.includes('BEGIN:VALARM'));
  assert.ok(ics.includes('TRIGGER:-PT30M'));
  assert.ok(ics.trimEnd().endsWith('END:VCALENDAR'));
  assert.ok(ics.includes('\r\n'));
});

test('buildIcs：超长中文描述按 RFC 5545 折行（续行以空格开头）', () => {
  const longDesc = '这是一段很长的说明'.repeat(12);
  const ics = buildIcs([
    {
      title: 't',
      description: longDesc,
      start: new Date(2026, 11, 20, 5, 10, 0),
      end: new Date(2026, 11, 20, 6, 10, 0)
    }
  ]);
  assert.ok(ics.includes('\r\n '), '应有折行续行');
  // 每一物理行（按字节）不应超过 75 + 换行，粗略验证无超长行
  const lines = ics.split('\r\n');
  for (const ln of lines) {
    assert.ok(Buffer.byteLength(ln, 'utf8') <= 76, `行过长: ${ln.length}`);
  }
});
