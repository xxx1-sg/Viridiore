/** 上山中：全屏的「现在安全吗」页面，只在记录时才有内容 */
import { icon } from '../core/icons.js';
import { currentMountain } from '../state.js';
import { appState } from '../state.js';
import { getTrailTracker, trailSnapshot, onTrailEvent } from '../services/session.js';
import { sunTimes } from '../services/sun.js';
import { formatTime, formatDuration } from '../core/format.js';
import { copyText } from '../services/exporter.js';
import { navigate } from '../router.js';
import { escapeHtml } from '../core/dom.js';
import { toastOk, toastError } from '../core/toast.js';
import { trailRepo } from '../core/store.js';
import { distanceToPolyline, haversineMeters } from '../services/route.js';

const DESCEND_BEFORE_MS = 60 * 60 * 1000; // 日落前 60 分钟必须开始下撤

function gapText(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '已过';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export default {
  id: 'hike',
  title: '上山中',
  icon: 'footprint',

  template() {
    return `<div class="hike" id="hikeRoot">
      <div class="loading-inline"><span class="spinner"></span>正在读取定位状态…</div>
    </div>`;
  },

  async mount(el) {
    const root = el.querySelector('#hikeRoot');
    const tracker = getTrailTracker();
    let timer = null;
    // 上次同山轨迹：用于「沿线偏航提醒」；超时下撤只提醒一次，避免反复弹
    let referenceTrail = null;
    let overdueNotified = false;

    const mountain = () => currentMountain();
    const sun = () => sunTimes(new Date(), mountain().lat, mountain().lon);

    // 异步加载上次同山轨迹作为对照基准（取不到就静默，不影响记录）
    (async () => {
      try {
        const list = await trailRepo.list();
        const m = mountain();
        referenceTrail =
          list.find((t) => t.mountainId === m.id && (t.points || []).length > 3) || null;
        render();
      } catch {
        referenceTrail = null;
      }
    })();

    const renderIdle = () => {
      root.innerHTML = `
        <div class="hike-idle">
          <div class="hike-idle__mark">${icon('footprint', 44)}</div>
          <h1 class="hike-idle__title">上山中</h1>
          <p class="hike-idle__desc">
            这一页只在记录轨迹时出现：大字、常亮、离线预报、天黑倒计时。<br />
            现在还没有开始记录。
          </p>
          <button class="btn btn--primary btn--lg" type="button" data-action="start">开始记录</button>
          <button class="btn btn--ghost" type="button" data-action="exit">回到轨迹页</button>
          <p class="hike-idle__note">开始后可以随时退出这一页，记录不会停。</p>
        </div>`;
      document.title = '上山中 · 晓山青';
    };

    const renderLive = () => {
      const snap = trailSnapshot();
      const m = mountain();
      const stats = snap.stats;
      const last = snap.points?.[snap.points.length - 1];
      const s = sun();
      const sunset = s.sunset ? new Date(s.sunset) : null;
      const descendAt = sunset ? new Date(sunset.getTime() - DESCEND_BEFORE_MS) : null;
      const left = sunset ? sunset.getTime() - Date.now() : NaN;
      const wx = appState.weather;
      const stale = wx?.stale;

      const overdue = descendAt ? Date.now() > descendAt.getTime() : false;
      if (overdue && !overdueNotified) {
        overdueNotified = true;
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification('晓山青 · 该下撤了', {
              body: `已过预计下撤时间 ${formatTime(descendAt)}，请立即下撤`,
              icon: './icons/icon-192.png'
            });
          }
        } catch {
          /* 通知不可用则忽略，页面上的红色横幅仍然有效 */
        }
      }
      let deviation = null;
      if (referenceTrail && last && snap.points.length) {
        // 只在上山起点与上次轨迹起点接近（<500 m，多半是同一条路）时才对照，
        // 免得把另一条登山口上去的路线当成"偏离"，制造假警报。
        const startPt = snap.points[0];
        const refStart = referenceTrail.points[0];
        const startGap = haversineMeters(startPt.lat, startPt.lon, refStart.lat, refStart.lon);
        if (startGap < 500) {
          const d = distanceToPolyline(last.lat, last.lon, referenceTrail.points);
          if (Number.isFinite(d)) deviation = Math.round(d);
        }
      }

      root.innerHTML = `
        <div class="hike-top">
          <button class="hike-exit" type="button" data-action="exit">‹ 退出（不停止记录）</button>
          <span class="hike-badge">记录中${
            stale ? ` · 离线 ${formatTime(wx.updatedAt)}` : ''
          }</span>
        </div>

        ${
          overdue
            ? `<div class="hike-overdue">${icon('alert', 16)} 已过预计下撤时间（${formatTime(
                descendAt
              )}），请立即下撤</div>`
            : ''
        }

        <div class="hike-hero">
          <div class="hike-hero__place">${escapeHtml(m.name)} · ${escapeHtml(m.area || '')}${
            last?.altitude != null ? ` · ${Math.round(last.altitude)} m` : ''
          }</div>
          <div class="hike-hero__num"><b>${gapText(left)}</b><span>距日落</span></div>
          <div class="hike-hero__sub">${
            descendAt
              ? `预计 ${formatTime(descendAt)} 开始下撤 · 日落 ${formatTime(sunset)}`
              : '今天的日落时间取不到'
          }</div>
        </div>

        <div class="hike-stats">
          <div><b>${((stats?.distance || 0) / 1000).toFixed(2)}</b><span>公里</span></div>
          <div><b>${stats?.elevation?.gain || 0}</b><span>爬升 m</span></div>
          <div><b>${formatDuration(stats?.duration || 0)}</b><span>用时</span></div>
          <div><b>${last?.altitude != null ? Math.round(last.altitude) : '--'}</b><span>海拔 m</span></div>
        </div>

        <div class="hike-safety">
          ${icon('alert', 15)}
          <span>${
            descendAt
              ? `<b>${formatTime(descendAt)} 必须开始下撤。</b>留足 60 分钟余量，别等天黑了才动身。`
              : '取不到日落时间，按手机时间和路标自行判断下撤。'
          }</span>
        </div>

        ${
          deviation != null
            ? `<div class="hike-devia${deviation > 150 ? ' is-off' : ''}">${icon(
                'navigation',
                14
              )} ${
                deviation > 150
                  ? `偏离上次同路线轨迹约 ${deviation} m，请确认方向`
                  : `距上次同路线轨迹约 ${deviation} m`
              }</div>`
            : ''
        }

        <div class="hike-gps">
          <span class="dot"></span>
          <span>${last ? `GPS ±${Math.round(last.accuracy || 0)}m` : '等待第一个定位点'}</span>
          <span>·</span>
          <span>${snap.points.length} 个点</span>
          <span class="right">${
            snap.status?.paused ? '已暂停' : `${stats?.avgSpeed ? `${stats.avgSpeed} m/s` : '记录中'}`
          }</span>
        </div>

        <div class="hike-actions">
          <button class="btn btn--dawn btn--block btn--lg" type="button" data-action="muster">
            ${icon('send', 17)} 报平安 · 复制位置与时间
          </button>
          <button class="btn btn--ghost btn--block" type="button" data-action="finish">结束并保存</button>
        </div>
      `;
      document.title = '上山中 · 晓山青';
    };

    const render = () => {
      const running = trailSnapshot().status?.running;
      if (running) renderLive();
      else renderIdle();
    };

    const muster = async () => {
      const snap = trailSnapshot();
      const m = mountain();
      const last = snap.points?.[snap.points.length - 1];
      const s = sun();
      const descendAt = s.sunset ? new Date(new Date(s.sunset).getTime() - DESCEND_BEFORE_MS) : null;
      const lines = [
        `【晓山青 · 报平安】${m.name}`,
        `${formatTime(Date.now())}${last?.altitude != null ? ` · 海拔 ${Math.round(last.altitude)} m` : ''}`,
        last ? `坐标 ${last.lat.toFixed(5)}, ${last.lon.toFixed(5)}` : '坐标还没取到',
        descendAt ? `预计 ${formatTime(descendAt)} 开始下撤（日落 ${formatTime(s.sunset)}）` : '',
        '这条消息由我手动发送，收到请回个话。'
      ].filter(Boolean);
      try {
        await copyText(lines.join('\n'));
        toastOk('已复制，粘贴到微信发给家人');
      } catch {
        toastError('复制失败，请手动截图');
      }
    };

    el.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'exit') {
        navigate('trail');
        return;
      }
      if (action === 'start') {
        try {
          await tracker.start();
          toastOk('已开始记录，这一页会一直跟着你');
        } catch (err) {
          toastError(err.message || '定位失败，检查权限');
        }
        return;
      }
      if (action === 'muster') {
        await muster();
        return;
      }
      if (action === 'finish') {
        navigate('trail?finish=1');
      }
    });

    const off = onTrailEvent(() => render());
    render();
    el._refreshHike = () => render();
    timer = setInterval(() => {
      if (trailSnapshot().status?.running) renderLive();
    }, 30000);

    return () => {
      clearInterval(timer);
      off();
    };
  },

  onShow(section) {
    section?._refreshHike?.();
  }
};
