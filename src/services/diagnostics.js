/**
 * 本机运行诊断。
 *
 * 只记录事件计数、耗时和错误摘要，不记录轨迹坐标、恢复码、请求 URL 或用户输入。
 * 数据只写 localStorage，不上传；设置页里可看最近 24 小时的取数成功率与错误摘要。
 *
 * 设计目标是"自己能在出事时看见"，而不是产品分析：没有用户 ID、没有跨设备聚合。
 */
const KEY = 'mossy.diagnostics';
const MAX_EVENTS = 300;
export const WINDOW_MS = 24 * 60 * 60 * 1000;

export const DIAGNOSTIC_LABELS = {
  boot: '启动',
  weather: '天气取数',
  update: '更新检查',
  error: '未捕获错误',
  sw: 'Service Worker'
};

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function clip(value, max) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function readDiagnostics() {
  const store = storage();
  if (!store) return [];
  try {
    const list = JSON.parse(store.getItem(KEY) || '[]');
    if (!Array.isArray(list)) return [];
    return list.filter(
      (e) =>
        e &&
        typeof e === 'object' &&
        typeof e.type === 'string' &&
        Number.isFinite(Number(e.at))
    );
  } catch {
    return [];
  }
}

export function recordDiagnostic(type, { ok = true, ms = null, detail = '' } = {}) {
  const store = storage();
  if (!store) return;
  const event = {
    type: clip(type, 32) || 'unknown',
    ok: Boolean(ok),
    at: Date.now(),
    detail: clip(detail, 160)
  };
  const numericMs = Number(ms);
  if (Number.isFinite(numericMs) && numericMs >= 0) event.ms = Math.round(numericMs);

  try {
    const list = readDiagnostics();
    list.push(event);
    store.setItem(KEY, JSON.stringify(list.slice(-MAX_EVENTS)));
  } catch {
    /* 配额满 / 隐私模式：诊断不能影响主流程 */
  }
}

export function clearDiagnostics() {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(KEY);
  } catch {
    /* 忽略 */
  }
}

/**
 * 给设置页的摘要。`events` 可注入，方便单测；生产默认读取本机记录。
 */
export function summarizeDiagnostics(events = readDiagnostics(), now = Date.now()) {
  const since = now - WINDOW_MS;
  const recent = (Array.isArray(events) ? events : []).filter(
    (e) => e && Number.isFinite(Number(e.at)) && Number(e.at) >= since && Number(e.at) <= now
  );

  /** @type {Record<string, {label:string,total:number,ok:number,fail:number,avgMs:number|null,details:Record<string,number>}>} */
  const types = {};
  for (const e of recent) {
    const type = String(e.type || 'unknown');
    const row =
      types[type] ||
      (types[type] = {
        label: DIAGNOSTIC_LABELS[type] || type,
        total: 0,
        ok: 0,
        fail: 0,
        avgMs: null,
        details: {},
        _msSum: 0,
        _msCount: 0
      });
    row.total += 1;
    if (e.ok) row.ok += 1;
    else row.fail += 1;
    const ms = Number(e.ms);
    if (Number.isFinite(ms)) {
      row._msSum += ms;
      row._msCount += 1;
    }
    const detail = String(e.detail || '').trim();
    if (detail) row.details[detail] = (row.details[detail] || 0) + 1;
  }

  const outTypes = {};
  for (const [type, row] of Object.entries(types)) {
    outTypes[type] = {
      label: row.label,
      total: row.total,
      ok: row.ok,
      fail: row.fail,
      avgMs: row._msCount ? Math.round(row._msSum / row._msCount) : null,
      details: row.details
    };
  }

  const errors = recent
    .filter((e) => !e.ok)
    .slice(-10)
    .map((e) => ({
      type: String(e.type || 'unknown'),
      detail: String(e.detail || '').slice(0, 160),
      at: Number(e.at)
    }));

  return {
    generatedAt: now,
    windowHours: WINDOW_MS / 3600000,
    total: recent.length,
    types: outTypes,
    errors
  };
}

/** 文本版摘要：便于复制到 issue / 聊天里求助 */
export function diagnosticsReport(summary = summarizeDiagnostics()) {
  const lines = [`本机运行诊断 · 最近 ${summary.windowHours} 小时 · 共 ${summary.total} 条事件`];
  const rows = Object.values(summary.types);
  if (!rows.length) lines.push('暂无事件。');
  for (const row of rows) {
    const rate = row.total ? Math.round((row.ok / row.total) * 100) : 0;
    const ms = row.avgMs == null ? '' : ` · 平均 ${row.avgMs}ms`;
    lines.push(`- ${row.label}：成功 ${rate}%（${row.ok}/${row.total}）${ms}`);
    const details = Object.entries(row.details);
    if (details.length) {
      lines.push(
        `  ${details
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([k, n]) => `${k}×${n}`)
          .join(' · ')}`
      );
    }
  }
  if (summary.errors.length) {
    lines.push('最近错误：');
    for (const e of summary.errors) {
      lines.push(`- ${new Date(e.at).toLocaleString('zh-CN')} ${e.type}${e.detail ? `：${e.detail}` : ''}`);
    }
  }
  return lines.join('\n');
}
