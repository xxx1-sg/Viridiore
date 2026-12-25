/**
 * 轻量日历导出：把一次上山计划写成标准 .ics 文件，用户一键加入系统日历。
 *
 * 为什么值得做：浏览器的 Web Notification 在应用关闭后不生效（README 已承认），
 * 而日历事件由**系统**负责提醒，跨 PWA / Windows / Android / iOS 都可靠，且零后端。
 */

const pad2 = (n) => String(n).padStart(2, '0');

/** UTF-8 字节长度（浏览器与 Node 都可用，不依赖 Buffer） */
function utf8Length(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
  return unescape(encodeURIComponent(str)).length;
}

/** 转成 iCalendar 的 UTC 时间戳：YYYYMMDDTHHMMSSZ */
export function icsDateUTC(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  );
}

/** 转成 iCalendar 的本地浮动时间戳（无 Z，表示「设备本地时间」） */
export function icsDateLocal(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return (
    `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
  );
}

/** iCalendar 文本转义：反斜杠、分号、逗号、换行 */
export function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/**
 * 按 RFC 5545 折行：每行不超过 75 字节，续行以单个空格开头。
 * 用字符级累加确保不会把多字节汉字切坏（切坏会导致日历 App 乱码）。
 */
function foldLine(line) {
  const out = [];
  let current = '';
  let currentBytes = 0;
  let cap = 75;
  for (const chr of line) {
    const cb = utf8Length(chr);
    if (currentBytes + cb > cap && current) {
      out.push(current);
      current = '';
      currentBytes = 0;
      cap = 74; // 续行前面要加一个空格，可用字节少 1
    }
    current += chr;
    currentBytes += cb;
  }
  if (current || !out.length) out.push(current);
  return out.join('\r\n ');
}

/**
 * 生成完整 VCALENDAR 文本。events 可含多个 VEVENT。
 * @param {Array<{uid?:string,title:string,description?:string,location?:string,
 *   start:Date,end:Date,alarmMinutesBefore?:number}>} events
 */
export function buildIcs(events = []) {
  const now = icsDateUTC(new Date());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//XiaoShanQing//Viridiore//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];

  events.forEach((ev, i) => {
    const uid = ev.uid || `xiaoshanqing-${now}-${i}@viridiore`;
    if (!(ev.start instanceof Date) || !(ev.end instanceof Date)) return;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${now}`);
    lines.push(`DTSTART:${icsDateLocal(ev.start)}`);
    lines.push(`DTEND:${icsDateLocal(ev.end)}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.description) lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    if (Number.isFinite(ev.alarmMinutesBefore) && ev.alarmMinutesBefore > 0) {
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeIcsText(ev.title)}`);
      lines.push(`TRIGGER:-PT${Math.round(ev.alarmMinutesBefore)}M`);
      lines.push('END:VALARM');
    }
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

/** 触发浏览器/桌面端下载 .ics 文件 */
export function downloadIcs(filename, content) {
  if (typeof document === 'undefined') return false;
  try {
    const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'xiaoshanqing.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return true;
  } catch {
    return false;
  }
}
