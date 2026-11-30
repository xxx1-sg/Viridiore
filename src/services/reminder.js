/**
 * 本地提醒。
 *
 * 说明：纯前端 + 无后端推送的条件下，只能在「应用打开或在后台存活」时用系统通知提醒。
 * 真正的定时后台推送需要服务端 Web Push 或原生插件（见 README 的「后续项」）。
 * 但「打开 App 时补发到点提醒」已经能覆盖大多数"睡前查一次、次日清晨出发"的场景。
 */
const KEY = 'mossy.reminders';
const timers = new Map();

function read() {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

function write(a) {
  try {
    localStorage.setItem(KEY, JSON.stringify(a.slice(-50)));
  } catch {
    /* ignore */
  }
}

export function notifySupported() {
  return typeof Notification !== 'undefined';
}

export async function requestPermission() {
  if (!notifySupported()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function reminderList() {
  return read()
    .filter((r) => !r.fired && r.fireAt > Date.now())
    .sort((a, b) => a.fireAt - b.fireAt);
}

function fire(r) {
  try {
    if (notifySupported() && Notification.permission === 'granted') {
      new Notification(r.title || '晓山青提醒', {
        body: r.body || '',
        icon: './icons/icon-192.png',
        tag: r.id
      });
    }
  } catch {
    /* ignore */
  }
  const list = read();
  const i = list.findIndex((x) => x.id === r.id);
  if (i >= 0) {
    list[i].fired = true;
    write(list);
  }
  timers.delete(r.id);
}

function arm(r) {
  if (r.fired) return;
  const delay = r.fireAt - Date.now();
  if (delay <= 0) return;
  const tid = setTimeout(() => fire(r), Math.min(delay, 2147483647));
  timers.set(r.id, tid);
}

export function addReminder({ title, body, fireAt, id }) {
  const rec = {
    id: id || `rem_${fireAt}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    body,
    fireAt,
    fired: false
  };
  const list = read().filter((r) => r.id !== rec.id);
  list.push(rec);
  write(list);
  arm(rec);
  return rec;
}

export function removeReminder(id) {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  write(read().filter((r) => r.id !== id));
}

/** 应用启动时调用：补发到点未发的，并重新排程未来的 */
export function processDue() {
  const list = read();
  let changed = false;
  list.forEach((r) => {
    if (r.fired) return;
    if (r.fireAt <= Date.now()) {
      fire(r);
      changed = true;
    } else {
      arm(r);
    }
  });
  if (changed) write(list);
}

/** 目标日的前一晚 21:00（本地时间） */
function eveningBefore(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  if (!m) return 0;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1, 21, 0, 0);
  return d.getTime();
}

/**
 * 为「未来的好窗口」自动排提醒（同一山+模式+日期只排一次）。
 * 只有概率达到阈值时才排。
 */
export function maybeAutoRemind({
  mountainId,
  mountainName,
  mode,
  date,
  probability,
  threshold = 60
}) {
  const fireAt = eveningBefore(date);
  if (!fireAt || fireAt <= Date.now()) return null;
  const p = Math.round(Number(probability) || 0);
  if (p < threshold) return null;
  const id = `auto_${mountainId}_${mode}_${date}`;
  if (read().some((r) => r.id === id)) return null;
  const kind = mode === 'stars' ? '星空' : mode === 'sunrise' ? '日出' : '云海';
  return addReminder({
    id,
    title: `明早${mountainName}值得去`,
    body: `${kind}概率约 ${p}%。打开晓山青看具体时间与出行方案。`,
    fireAt
  });
}
