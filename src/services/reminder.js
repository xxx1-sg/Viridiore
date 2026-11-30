/**
 * 本地提醒。
 *
 * 分两条路径：
 *  - 原生端（Capacitor Andrid/iOS）：用 @capacitor/local-notifications 交给系统闹钟，
 *    **App 关闭也能按时提醒**（真·后台）。需在装好原生工具链的机器上 `npx cap sync`。
 *  - 浏览器 / PWA / 桌面端：退化为 Web Notification + 定时器，仅在应用打开或后台存活时生效。
 */
const KEY = 'mossy.reminders';
const CHANNEL_ID = 'chase';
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

function isNative() {
  return !!(typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.());
}

/* ---------------- 原生插件（懒加载，缺失自动降级） ---------------- */
let nativePlugin; // undefined=未尝试, null=不可用, object=可用

async function getNative() {
  if (nativePlugin !== undefined) return nativePlugin;
  if (!isNative()) {
    nativePlugin = null;
    return null;
  }
  try {
    const mod = await import('@capacitor/local-notifications');
    const np = mod.LocalNotifications || mod.default?.LocalNotifications || null;
    if (np) {
      try {
        await np.createChannel({
          id: CHANNEL_ID,
          name: '追光提醒',
          importance: 4,
          visibility: 1
        });
      } catch {
        /* 平台不支持 channel 时忽略 */
      }
    }
    nativePlugin = np;
  } catch {
    nativePlugin = null;
  }
  return nativePlugin;
}

/** 稳定的正整数 id（Capacitor 要求 32 位 int） */
function numId(str) {
  let h = 5381;
  for (let i = 0; i < String(str).length; i++) h = ((h << 5) + h + String(str).charCodeAt(i)) | 0;
  return Math.abs(h) % 2147483647 || 1;
}

async function scheduleNative(np, rec) {
  try {
    await np.schedule({
      notifications: [
        {
          id: numId(rec.id),
          title: rec.title || '晓山青提醒',
          body: rec.body || '',
          channelId: CHANNEL_ID,
          schedule: { at: new Date(rec.fireAt), allowWhileIdle: true }
        }
      ]
    });
  } catch {
    // 原生排程失败就退回 Web 定时器，别把提醒弄丢
    arm(rec);
  }
}

/* ---------------- 公共 API ---------------- */
export function notifySupported() {
  return isNative() || typeof Notification !== 'undefined';
}

export async function requestPermission() {
  const np = await getNative();
  if (np) {
    try {
      const cur = await np.checkPermissions();
      if (cur.display === 'granted') return 'granted';
      const req = await np.requestPermissions();
      return req.display === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }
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
    if (
      notifySupported() &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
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

export async function addReminder({ title, body, fireAt, id }) {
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

  const np = await getNative();
  if (np) await scheduleNative(np, rec);
  else arm(rec);
  return rec;
}

export async function removeReminder(id) {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  write(read().filter((r) => r.id !== id));
  const np = await getNative();
  if (np) {
    try {
      await np.cancel({ notifications: [{ id: numId(id) }] });
    } catch {
      /* ignore */
    }
  }
}

/** 应用启动时调用：原生端由系统调度，无需补发；Web 端补发到点未发的并重排未来 */
export async function processDue() {
  const np = await getNative();
  if (np) return;
  read().forEach((r) => {
    if (r.fired) return;
    if (r.fireAt <= Date.now()) fire(r);
    else arm(r);
  });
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
