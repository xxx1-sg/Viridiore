/** 设置页：数据源、样本、外观、数据管理 */
import { icon, brandMark } from '../core/icons.js';
import { config } from '../config.js';
import { prefsStore, clearAllData, bus } from '../core/store.js';
import { themeManager } from '../core/theme.js';
import { ensureWeather } from '../state.js';
import { qweather } from '../services/qweather.js';
import { feedbackStats, invalidateCalibrationCache } from '../services/calibration.js';
import { buildExportBundle } from '../services/feedback.js';
import { exportCheckins, checkinStats } from '../services/checkin.js';
import { revokeSighting, mySightingIds } from '../services/sightings.js';
import { toastOk, toastError, toastWarn } from '../core/toast.js';
import { confirmDialog, formDialog, openModal } from '../core/modal.js';
import { copyText, download } from '../services/exporter.js';
import { sendFeedback } from '../services/backend.js';
import {
  clearAccount,
  createAccount,
  deleteCloudAccount,
  getAccount,
  isSignedIn,
  lastSyncAt,
  restoreAccount,
  rotateRecoveryCode,
  syncNow
} from '../services/sync.js';
import { escapeHtml } from '../core/dom.js';
import { manualCheck, hasDesktopUpdater } from '../services/updater.js';
import { computeAchievements } from '../services/achievements.js';
import {
  customMountains,
  addCustomMountain,
  removeCustomMountain,
  nearestMountains
} from '../data/customMountains.js';
import { buildFullBackup, restoreBackup } from '../services/dataTransfer.js';
import { navigate } from '../router.js';
import {
  notifySupported,
  requestPermission,
  reminderList,
  removeReminder,
  addReminder
} from '../services/reminder.js';
import { getPosition } from '../services/geo.js';
import {
  clearDiagnostics,
  diagnosticsReport,
  summarizeDiagnostics
} from '../services/diagnostics.js';

function detectPlatform() {
  const ua = navigator.userAgent;
  if (/Electron/i.test(ua)) return 'Windows 桌面版（Electron）';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad/i.test(ua)) return 'iOS';
  if (/Macintosh/i.test(ua)) return 'macOS';
  return '浏览器 / PWA';
}

function diagnosticBody(summary) {
  const rows = Object.values(summary.types);
  const typeHtml = rows.length
    ? rows
        .map((row) => {
          const pct = row.total ? Math.round((row.ok / row.total) * 100) : 0;
          const ms = row.avgMs == null ? '' : ` · 平均 ${row.avgMs}ms`;
          const details = Object.entries(row.details)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([k, n]) => `${escapeHtml(k)} × ${n}`)
            .join(' · ');
          return `<div class="card" style="padding:12px 14px">
            <div class="row row--between" style="gap:10px;align-items:center">
              <strong>${escapeHtml(row.label)}</strong>
              <span class="badge">${pct}% 成功</span>
            </div>
            <div class="muted" style="font-size:12px;margin-top:4px">成功 ${row.ok} / ${row.total}${row.fail ? ` · 失败 ${row.fail}` : ''}${ms}</div>
            ${details ? `<div class="muted" style="font-size:11px;margin-top:4px">${details}</div>` : ''}
          </div>`;
        })
        .join('')
    : '<div class="empty"><div class="empty__desc">最近 24 小时没有诊断事件。</div></div>';

  const errors = summary.errors.length
    ? summary.errors
        .map(
          (e) =>
            `<li>${escapeHtml(new Date(e.at).toLocaleString('zh-CN'))} · ${escapeHtml(
              e.type
            )}${e.detail ? `：${escapeHtml(e.detail)}` : ''}</li>`
        )
        .join('')
    : '<li>最近没有错误。</li>';

  return `<div id="diagReport">
    <p class="field__hint" style="margin:0 0 10px">
      最近 ${summary.windowHours} 小时共 ${summary.total} 条事件。只记录计数、耗时和错误摘要，存在本机、不上传。
    </p>
    <div style="display:grid;gap:8px">${typeHtml}</div>
    <h4 style="margin:14px 0 6px;font-size:13px">错误摘要</h4>
    <ul class="travel-list" style="font-size:12px">${errors}</ul>
  </div>`;
}

export default {
  id: 'settings',
  title: '设置',
  icon: 'settings',

  template() {
    const cfg = config.all;
    const proxyOn = config.usesProxy();
    const hasKey = !!config.get('qweather.key');
    const hasHost = !!config.get('qweather.host');
    const src = config.hasQWeather()
      ? proxyOn
        ? '和风天气（经代理） + Open-Meteo（高空层结）'
        : '和风天气（实况 + 预报） + Open-Meteo（高空层结）'
      : hasKey && !hasHost
        ? 'Open-Meteo（和风已填 Key，还差 API Host）'
        : 'Open-Meteo（免费，无需 Key）';

    // 云同步：只有配了后台才出现
    const signedIn = config.hasBackend() && isSignedIn();
    const account = signedIn ? getAccount() : null;
    const syncedAt = signedIn ? lastSyncAt() : 0;
    const syncSub = signedIn
      ? `${account?.accountId || ''}${syncedAt ? ` · 上次同步 ${new Date(syncedAt).toLocaleString('zh-CN')}` : ' · 还没同步过'}`
      : '同步轨迹坐标与名称；不采集设备号、邮箱或真实身份。轨迹在服务端可见，请保管恢复码';
    const diag = summarizeDiagnostics();
    const diagState = diag.total ? `${diag.total} 条事件` : '暂无事件';
    return `
      <div class="page-head">
        <div>
          <h1 class="page-head__title">设置</h1>
          <p class="page-head__desc">当前数据来源：${src}</p>
        </div>
      </div>

      <div class="card" style="padding:12px 16px;margin-bottom:16px;display:flex;gap:10px;align-items:flex-start">
        <span style="color:var(--moss-400);flex:0 0 auto;margin-top:1px">${icon('sparkles', 16)}</span>
        <span style="font-size:13px;line-height:1.55">无需注册即可使用：预报走 Open-Meteo，打开就是真实数据。下方「高级设置」里的和风天气只是<strong>可选增强</strong>，可以跳过。</span>
      </div>

      <details class="settings-adv">
        <summary class="settings-adv__summary">
          <span>${icon('settings', 16)} 高级设置 · 和风天气 / 模型校准</span>
          <span class="settings-adv__hint">可选，普通使用可跳过</span>
        </summary>
      <section class="section">
        <div class="settings-group">
          <div class="settings-group__title">和风天气 <span style="font-size:11px;font-weight:600;color:var(--moss-400);border:1px solid var(--moss-400);border-radius:999px;padding:1px 8px;margin-left:8px;vertical-align:middle">可选 · 可跳过</span></div>
          <p class="field__hint" style="margin:-6px 0 14px">
            <strong>不填完全不影响使用</strong>：预报走 Open-Meteo，打开即可看真实数据；追光的高空层结也来自 Open-Meteo，和风替不了。
            填了只是多两样——<strong>中国气象局预警</strong>和<strong>国控站官方 AQI</strong>，并让「现在」改用国内站点实况（更贴手机自带天气）。
          </p>
          ${
            proxyOn
              ? `<div class="field" style="margin-bottom:14px">
            <span class="field__label">代理服务</span>
            <div class="input" style="display:flex;align-items:center;overflow-x:auto;white-space:nowrap;color:var(--moss-300)">${escapeHtml(
              cfg.qweather.proxy || ''
            )}</div>
            <span class="field__hint">已启用代理：和风 Key 保存在服务端，本机既不需要、也填不了。换 Key 或换 Host 只需改 Worker，不用重新发版。</span>
          </div>`
              : `<label class="field" style="margin-bottom:14px">
            <span class="field__label">API Key</span>
            <input class="input" id="qwKey" type="password" placeholder="粘贴你的和风天气 Key" value="${escapeHtml(
              cfg.qweather.key || ''
            )}" />
          </label>
          <label class="field" style="margin-bottom:14px">
            <span class="field__label">API Host</span>
            <input class="input" id="qwHost" type="text" placeholder="https://xxxxxxxx.re.qweatherapi.com" value="${escapeHtml(
              cfg.qweather.host || ''
            )}" />
            <span class="field__hint">2024 年后注册的账号必须填专属 Host，否则接口返回 403 Invalid Host。<br />在控制台「项目管理 → 打开项目」里复制，形如 https://abcdefg.re.qweatherapi.com，结尾不要带斜杠。</span>
          </label>`
          }
          <div class="row" style="gap:8px">
            <button class="btn btn--sm btn--primary" type="button" data-action="test-weather">${icon(
              'activity',
              14
            )} 测试连接</button>
            <button class="btn btn--sm btn--ghost" type="button" data-action="open-qw">申请地址</button>
          </div>
          <p class="field__hint" style="margin-top:12px">
            ${
              proxyOn
                ? '代理模式下客户端不持有任何凭据，安装包被解包也扒不到 Key。请仍在和风控制台开启用量告警，避免代理被刷爆额度。'
                : '前端 Key 一定会被扒出来。上线前请在和风控制台设置域名白名单并开启用量告警，或部署 worker/ 里的代理改为走服务端。'
            }
          </p>
        </div>
      </section>

      ${
        config.hasBackend()
          ? `<section class="section">
        <div class="settings-group">
          <div class="settings-group__title">云同步</div>
          <button class="list-row" type="button" data-action="sync-account">
            <span class="list-row__icon">${icon('cloud', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title" id="syncTitle">${signedIn ? '云同步已启用' : '启用云同步'}</span>
              <span class="list-row__sub" id="syncSub">${escapeHtml(syncSub)}</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <button class="list-row" type="button" data-action="sync-now" id="syncNowRow"${signedIn ? '' : ' hidden'}>
            <span class="list-row__icon">${icon('refresh', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">立即同步</span>
              <span class="list-row__sub">本地为主，按修改时间对齐；你删掉的轨迹也会在别的设备上消失</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <button class="list-row" type="button" data-action="sync-restore">
            <span class="list-row__icon">${icon('lock', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">用恢复码恢复</span>
              <span class="list-row__sub">换设备时把之前保存的恢复码粘进来</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <button class="list-row" type="button" data-action="sync-rotate" id="syncRotateRow"${signedIn ? '' : ' hidden'}>
            <span class="list-row__icon">${icon('refresh', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">重新生成恢复码</span>
              <span class="list-row__sub">旧恢复码立即失效，其它设备需要用新码恢复</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <button class="list-row" type="button" data-action="sync-delete" id="syncDeleteRow"${signedIn ? '' : ' hidden'}>
            <span class="list-row__icon" style="color:var(--danger)">${icon('trash', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title" style="color:var(--danger)">注销并删除云端数据</span>
              <span class="list-row__sub">删除服务端账号与全部轨迹，本机数据不受影响，不可恢复</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <div class="field" id="syncRecovery" hidden>
            <span class="field__label">恢复码（只显示这一次）</span>
            <div class="input" id="syncRecoveryText" style="word-break:break-all;font-size:12px;font-family:ui-monospace,Consolas,monospace"></div>
            <span class="field__hint">没有邮箱也没有密码，丢了它就找不回这个账号。恢复码相当于唯一钥匙，建议存进密码管理器。<br />轨迹坐标以明文保存在你自建 Worker 的 D1 中，服务端可见。</span>
          </div>
        </div>
      </section>`
          : ''
      }

      <section class="section">
        <div class="settings-group">
          <div class="settings-group__title">模型校准</div>
          <button class="list-row" type="button" data-action="feedback">
            <span class="list-row__icon">${icon('sparkles', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">我的反馈样本</span>
              <span class="list-row__sub" id="fbSub">读取中…</span>
            </span>
            <span class="list-row__tail" id="fbCount">--</span>
          </button>
          <button class="list-row" type="button" data-action="export-feedback">
            <span class="list-row__icon">${icon('download', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">导出反馈样本（匿名）</span>
              <span class="list-row__sub">只含山、模式、日期、概率与结果；不含轨迹坐标、设备或账号</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <button class="list-row" type="button" data-action="export-checkins">
            <span class="list-row__icon">${icon('star', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">导出打卡样本（匿名）</span>
              <span class="list-row__sub">带照片的打卡也只导出 hasPhoto(0/1) 计数与概率结果；不含照片、坐标与文字</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          ${
            config.hasBackend()
              ? `<button class="list-row" type="button" data-action="upload-feedback">
            <span class="list-row__icon">${icon('send', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">上传反馈样本（匿名）</span>
              <span class="list-row__sub">交给自建后台汇总统计；服务端会去重，重复点不会多算</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>`
              : ''
          }
          <button class="list-row" type="button" data-action="reset-calib">
            <span class="list-row__icon">${icon('refresh', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">重置校准</span>
              <span class="list-row__sub">样本只留在本机，重置后概率回到未经校准的模型输出</span>
            </span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
        </div>
      </section>
      </details>

      <section class="section">
        <div class="settings-group">
          <div class="settings-group__title">外观</div>
          <div class="setting-row" style="border-bottom:none">
            <div class="setting-row__main">
              <div class="setting-row__title">主题</div>
              <div class="setting-row__desc" id="themeDesc">${themeManager.label()}</div>
            </div>
            <div class="segmented" id="themeSeg">
              ${['auto', 'light', 'dark']
                .map(
                  (m) =>
                    `<button type="button" data-theme-set="${m}" class="${themeManager.mode === m ? 'is-active' : ''}">${
                      { auto: '自动', light: '浅色', dark: '深色' }[m]
                    }</button>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="settings-group">
          <div class="settings-group__title">追光提醒</div>
          <p class="field__hint" style="margin:-6px 0 14px">
            <strong>只在应用打开或后台存活时生效</strong>：没有后端推送，无法在完全关闭时主动唤醒；真正定时推送需服务端 / 原生能力。
          </p>
          <div class="setting-row">
            <div class="setting-row__main">
              <div class="setting-row__title">开启追光提醒</div>
              <div class="setting-row__desc" id="reminderDesc">明早有好窗口时，提前一晚用系统通知提醒你</div>
            </div>
            <button class="btn btn--sm ${prefsStore.get('reminderEnabled') ? 'btn--primary' : 'btn--ghost'}" type="button" id="reminderToggle" data-action="reminder-toggle">
              ${prefsStore.get('reminderEnabled') ? '已开启' : '开启'}
            </button>
          </div>
          <label class="field" style="margin:14px 0 0">
            <span class="field__label">提醒阈值：概率 ≥ <b id="remThVal">${prefsStore.get('reminderThreshold', 60)}</b>%</span>
            <input class="input" id="remThreshold" type="range" min="40" max="90" step="5" value="${prefsStore.get('reminderThreshold', 60)}" />
          </label>
          <div class="row" style="gap:8px;margin-top:12px">
            <button class="btn btn--sm btn--ghost" type="button" data-action="reminder-test">发送测试提醒</button>
          </div>
          <div id="remList" style="margin-top:12px"></div>
        </div>
      </section>

      <section class="section">
        <div class="settings-group">
          <div class="settings-group__title">我的山峰</div>
          <p class="field__hint" style="margin:-6px 0 12px">内置 12 座之外，可添加自己的山头，会出现在首页 / 追光的选山横排。</p>
          <div id="customList"></div>
          <div class="row" style="gap:8px;margin-top:10px">
            <button class="btn btn--sm btn--primary" type="button" data-action="custom-add">添加山峰</button>
            <button class="btn btn--sm btn--ghost" type="button" data-action="custom-nearest">按定位推荐</button>
          </div>
          <div id="nearestList" style="margin-top:10px"></div>
        </div>
      </section>

      <section class="section">
        <div class="settings-group">
          <div class="settings-group__title">我的成就</div>
          <div id="achieveList"></div>
        </div>
      </section>

      <section class="section">
        <div class="settings-group">
          <div class="settings-group__title">数据</div>
          <button class="list-row" type="button" data-action="offline">
            <span class="list-row__icon">${icon('download', 18)}</span>
            <span class="list-row__main"><span class="list-row__title">离线包</span><span class="list-row__sub">按山下载底图与预报，山里没信号也能打开</span></span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <button class="list-row" type="button" data-action="import-data">
            <span class="list-row__icon">${icon('download', 18)}</span>
            <span class="list-row__main"><span class="list-row__title">导入 / 恢复备份</span><span class="list-row__sub">从导出的 JSON 恢复轨迹、反馈、偏好与自定义山峰</span></span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <input type="file" id="importFile" accept="application/json,.json" hidden />
          <button class="list-row" type="button" data-action="export-data">
            <span class="list-row__icon">${icon('download', 18)}</span>
            <span class="list-row__main"><span class="list-row__title">导出全部数据</span><span class="list-row__sub">轨迹、追光反馈、偏好、自定义山峰（JSON，不含照片）</span></span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <button class="list-row" type="button" data-action="revoke-sightings"${config.hasBackend() && mySightingIds().length ? '' : ' hidden'}>
            <span class="list-row__icon">${icon('shield', 18)}</span>
            <span class="list-row__main"><span class="list-row__title">撤回我公开的实况</span><span class="list-row__sub">删除你勾选过「公开实况」的匿名记录，服务端立即移除；本机打卡与照片不受影响</span></span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <button class="list-row" type="button" data-action="install">
            <span class="list-row__icon">${icon('expand', 18)}</span>
            <span class="list-row__main"><span class="list-row__title">安装到本机</span><span class="list-row__sub">PWA：添加到主屏幕 / 桌面</span></span>
            <span class="list-row__tail" id="installState">检查中</span>
          </button>
          <button class="list-row" type="button" data-action="clear">
            <span class="list-row__icon" style="color:var(--danger)">${icon('trash', 18)}</span>
            <span class="list-row__main"><span class="list-row__title" style="color:var(--danger)">清除全部数据</span><span class="list-row__sub">不可恢复，请先导出备份</span></span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
        </div>
      </section>

      <section class="section">
        <div class="settings-group">
          <div class="settings-group__title">更新</div>
          <button class="list-row" type="button" data-action="check-update">
            <span class="list-row__icon">${icon('refresh', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">检查更新</span>
              <span class="list-row__sub" id="updateSub">当前版本 v${__APP_VERSION__}</span>
            </span>
            <span class="list-row__tail" id="updateState">--</span>
          </button>
          <button class="list-row" type="button" data-action="diagnostics" id="diagButton">
            <span class="list-row__icon">${icon('activity', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">本机运行诊断</span>
              <span class="list-row__sub">最近 24h 取数成功率、缓存命中、启动耗时与错误摘要；只存本机</span>
            </span>
            <span class="list-row__tail" id="diagState">${escapeHtml(diagState)}</span>
          </button>
        </div>
      </section>

      <section class="section">
        <div class="card" style="text-align:center;padding:26px 20px">
          <div style="display:flex;justify-content:center;margin-bottom:10px">${brandMark(52)}</div>
          <div style="font-family:var(--font-display);font-size:20px;letter-spacing:.16em">晓山青</div>
          <div class="muted" style="font-size:11px;letter-spacing:.2em;margin-top:4px">VIRIDIORE</div>
          <div class="muted" style="font-size:12px;margin-top:14px">版本 v${__APP_VERSION__} · ${detectPlatform()}</div>
          <div class="muted" style="font-size:11px;margin-top:6px">不问天气好不好，只回答值不值得去</div>
        </div>
      </section>

      <p class="center muted" style="font-size:11px;padding:6px 0 10px">
        无痕山林 · 只带走照片，只留下脚印
      </p>
    `;
  },

  async mount(el) {
    const $ = (s) => el.querySelector(s);

    /** 同步状态变了就地改 DOM，不整页重渲染 */
    const refreshSyncUI = () => {
      const on = isSignedIn();
      const account = on ? getAccount() : null;
      const at = on ? lastSyncAt() : 0;

      const title = $('#syncTitle');
      if (title) title.textContent = on ? '云同步已启用' : '启用云同步';

      const sub = $('#syncSub');
      if (sub) {
        sub.textContent = on
          ? `${account?.accountId || ''}${at ? ` · 上次同步 ${new Date(at).toLocaleString('zh-CN')}` : ' · 还没同步过'}`
          : '同步轨迹坐标与名称；不采集设备号、邮箱或真实身份。轨迹在服务端可见，请保管恢复码';
      }

      const nowRow = $('#syncNowRow');
      if (nowRow) nowRow.hidden = !on;
      for (const sel of ['#syncRotateRow', '#syncDeleteRow']) {
        const row = $(sel);
        if (row) row.hidden = !on;
      }

      if (!on) {
        const box = $('#syncRecovery');
        if (box) box.hidden = true;
      }
    };

    const showRecovery = (token) => {
      const box = $('#syncRecovery');
      const text = $('#syncRecoveryText');
      if (!box || !text) return;
      text.textContent = token;
      box.hidden = false;
      // 顺手复制一份，用户多半不会手动抄 64 位十六进制
      navigator.clipboard?.writeText(token).catch(() => {});
    };

    const saveConfig = () => {
      // 代理模式下这两个输入框不渲染，别去读不存在的 DOM
      const keyEl = $('#qwKey');
      const hostEl = $('#qwHost');
      if (!keyEl || !hostEl) return;
      config.set({
        qweather: {
          key: keyEl.value.trim(),
          host: hostEl.value.trim()
        }
      });
      bus.emit('config:change', config.all);
    };

    el.querySelectorAll('input').forEach((input) => {
      input.addEventListener('change', () => {
        saveConfig();
        input.style.borderColor = 'var(--moss-400)';
        setTimeout(() => (input.style.borderColor = ''), 700);
      });
    });

    const refreshFeedback = async () => {
      const { total } = await feedbackStats();
      $('#fbCount').textContent = `${total} 条`;
      $('#fbSub').textContent =
        total < 3
          ? `已有 ${total} 条，满 3 条开始参与概率校准`
          : `已有 ${total} 条，已参与概率校准`;
    };

    el.addEventListener('click', async (e) => {
      const rmCustom = e.target.closest('[data-custom-remove]');
      if (rmCustom) {
        removeCustomMountain(rmCustom.dataset.customRemove);
        renderCustom();
        bus.emit('data:change', { kind: 'mountain' });
        return;
      }
      const rmRem = e.target.closest('[data-rem-remove]');
      if (rmRem) {
        removeReminder(rmRem.dataset.remRemove);
        refreshReminderUI();
        return;
      }
      const themeBtn = e.target.closest('[data-theme-set]');
      if (themeBtn) {
        themeManager.set(themeBtn.dataset.themeSet);
        el.querySelectorAll('[data-theme-set]').forEach((b) =>
          b.classList.toggle('is-active', b === themeBtn)
        );
        $('#themeDesc').textContent = themeManager.label();
        return;
      }

      const action = e.target.closest('[data-action]');
      if (!action) return;

      switch (action.dataset.action) {
        case 'test-weather': {
          saveConfig();
          if (!config.usesProxy()) {
            if (!config.get('qweather.key')) {
              toastWarn('请先填写 API Key');
              return;
            }
            if (!config.get('qweather.host')) {
              toastWarn('还差 API Host：控制台「项目管理 → 打开项目」里复制专属域名填进来');
              return;
            }
          }
          const btn = action;
          btn.disabled = true;
          btn.innerHTML = '<span class="spinner"></span> 测试中';
          try {
            const LAT = 22.5431;
            const LON = 114.0579;
            const data = await qweather.now(LON, LAT);
            const head = `连接成功${config.usesProxy() ? '（经代理）' : ''}：深圳 ${data.now.temp}℃ ${
              data.now.text
            }`;

            // Key 能取实况，不代表能用新版空气质量接口（v7/air/now 已下线），顺手验一下
            const air = await qweather.air(LAT, LON).catch(() => null);
            if (air?.aqi != null) {
              toastOk(`${head} · AQI ${air.aqi} ${air.category}`);
            } else {
              toastWarn(`${head}；但空气质量接口没返回数据，将沿用模式估算值`);
            }
            ensureWeather(true).catch(() => {});
          } catch (err) {
            toastError(`连接失败：${err.message}`);
          } finally {
            btn.disabled = false;
            btn.innerHTML = `${icon('activity', 14)} 测试连接`;
          }
          break;
        }
        case 'open-qw':
          window.open('https://console.qweather.com/', '_blank', 'noopener');
          break;
        case 'sync-account': {
          if (!config.hasBackend()) {
            toastWarn('没有配置后台地址（VITE_API_BASE）');
            return;
          }
          if (isSignedIn()) {
            const ok = await confirmDialog({
              title: '停用云同步？',
              desc: '只是这台设备不再同步。服务器上已有的轨迹不会被删除，恢复码仍然有效。',
              confirmText: '停用',
              danger: true
            });
            if (!ok) return;
            clearAccount();
            refreshSyncUI();
            toastOk('已停用，本机数据不受影响');
            return;
          }
          const btn = action;
          btn.disabled = true;
          try {
            const acct = await createAccount();
            showRecovery(acct.token);
            refreshSyncUI();
            toastOk('云同步已启用，请保存下面的恢复码');
          } catch (err) {
            toastError(`启用失败：${err.message}`);
          } finally {
            btn.disabled = false;
          }
          break;
        }

        case 'sync-now': {
          if (!isSignedIn()) {
            toastWarn('先启用云同步');
            return;
          }
          const btn = action;
          btn.disabled = true;
          try {
            const r = await syncNow();
            toastOk(`同步完成：拉取 ${r.pulled} 条，推送 ${r.pushed} 条，删除 ${r.deleted} 条`);
            refreshSyncUI();
          } catch (err) {
            toastError(`同步失败：${err.message}`);
          } finally {
            btn.disabled = false;
          }
          break;
        }

        case 'sync-rotate': {
          if (!isSignedIn()) {
            toastWarn('先启用云同步');
            return;
          }
          const ok = await confirmDialog({
            title: '重新生成恢复码？',
            desc: '旧恢复码会立即失效，其它设备必须重新粘贴新恢复码才能同步。本机数据不受影响。',
            confirmText: '重新生成',
            danger: true
          });
          if (!ok) return;
          const btn = action;
          btn.disabled = true;
          try {
            const rotated = await rotateRecoveryCode();
            showRecovery(rotated.token);
            refreshSyncUI();
            toastOk('恢复码已更新，旧恢复码已失效');
          } catch (err) {
            toastError(`更新失败：${err.message}`);
          } finally {
            btn.disabled = false;
          }
          break;
        }

        case 'sync-delete': {
          if (!isSignedIn()) {
            toastWarn('先启用云同步');
            return;
          }
          const ok = await confirmDialog({
            title: '注销并删除云端数据？',
            desc: '会删除服务器上的账号和全部轨迹，恢复码立即失效，无法恢复。本机轨迹不受影响。',
            confirmText: '删除云端数据',
            danger: true
          });
          if (!ok) return;
          const btn = action;
          btn.disabled = true;
          try {
            await deleteCloudAccount();
            const box = $('#syncRecovery');
            if (box) box.hidden = true;
            refreshSyncUI();
            toastOk('云端账号与轨迹已删除，本机数据保留');
          } catch (err) {
            toastError(`注销失败：${err.message}`);
          } finally {
            btn.disabled = false;
          }
          break;
        }

        case 'sync-restore': {
          if (!config.hasBackend()) {
            toastWarn('没有配置后台地址（VITE_API_BASE）');
            return;
          }
          const data = await formDialog({
            title: '用恢复码恢复',
            desc: '把之前保存的恢复码粘进来。恢复后本机轨迹会和服务器对齐。',
            fields: [
              {
                name: 'token',
                label: '恢复码',
                placeholder: '64 位十六进制字符串',
                required: true
              }
            ],
            submitText: '恢复'
          });
          if (!data || !data.token) return;
          try {
            const me = await restoreAccount(data.token);
            refreshSyncUI();
            toastOk(`已恢复账号，服务器上有 ${me.trails} 条轨迹`);
          } catch (err) {
            toastError(`恢复失败：${err.message}`);
          }
          break;
        }

        case 'upload-feedback': {
          if (!config.hasBackend()) {
            toastWarn('没有配置后台地址（VITE_API_BASE），无法上传');
            return;
          }
          const { rows } = await feedbackStats();
          if (!rows.length) {
            toastWarn('还没有反馈样本。到追光页点「看到了 / 白跑一趟」后再来上传');
            return;
          }
          const btn = action;
          btn.disabled = true;
          try {
            const r = await sendFeedback(rows);
            if (r.ok) {
              toastOk(`已上传 ${r.accepted} 条${r.duplicate ? `，${r.duplicate} 条重复已跳过` : ''}`);
            } else {
              toastWarn(`上传 ${r.accepted} 条，失败 ${r.failed} 条，稍后重试`);
            }
          } catch (err) {
            toastError(`上传失败：${err.message}`);
          } finally {
            btn.disabled = false;
          }
          break;
        }
        case 'feedback': {
          const { rows } = await feedbackStats();
          if (!rows.length) {
            toastWarn('还没有反馈样本。到追光页点「看到了 / 白跑一趟」');
            return;
          }
          toastOk(`共 ${rows.length} 条样本，最近一条预测 ${rows[rows.length - 1].predicted}%`);
          break;
        }
        case 'export-feedback': {
          const { rows } = await feedbackStats();
          if (!rows.length) {
            toastWarn('还没有反馈样本。到追光页点「看到了 / 白跑一趟」后再来导出');
            return;
          }
          const bundle = buildExportBundle(rows, { appVersion: __APP_VERSION__ });
          download(
            `xiaoshanqing-feedback-${new Date().toISOString().slice(0, 10)}.json`,
            JSON.stringify(bundle, null, 2),
            'application/json'
          );
          toastOk(`已导出 ${bundle.samples.length} 条匿名样本`);
          break;
        }
        case 'export-checkins': {
          const { total } = await checkinStats();
          if (!total) {
            toastWarn('还没有打卡记录。到追光页点「打卡带照片」后再来导出');
            return;
          }
          const bundle = await exportCheckins({ appVersion: __APP_VERSION__ });
          download(
            `xiaoshanqing-checkin-${new Date().toISOString().slice(0, 10)}.json`,
            JSON.stringify(bundle, null, 2),
            'application/json'
          );
          toastOk(`已导出 ${bundle.samples.length} 条匿名打卡样本`);
          break;
        }
        case 'reset-calib': {
          const ok = await confirmDialog({
            title: '重置校准？',
            desc: '会清空所有追光反馈样本，概率回到未经校准的模型输出。轨迹不受影响。',
            confirmText: '重置',
            danger: true
          });
          if (ok) {
            const { idb } = await import('../core/db.js');
            await idb.clear('feedback').catch(() => {});
            invalidateCalibrationCache();
            refreshFeedback();
            toastOk('已重置');
          }
          break;
        }
        case 'export-data': {
          const bundle = await buildFullBackup();
          download(
            `xiaoshanqing-backup-${new Date().toISOString().slice(0, 10)}.json`,
            JSON.stringify(bundle, null, 2),
            'application/json'
          );
          toastOk('已导出 JSON 备份（可日后「导入 / 恢复」）');
          break;
        }
        case 'revoke-sightings': {
          if (!config.hasBackend()) {
            toastWarn('未配置自建后台，没有可撤回的公开实况');
            return;
          }
          const ids = mySightingIds();
          if (!ids.length) {
            toastOk('你还没有公开过实况');
            return;
          }
          const ok = await confirmDialog({
            title: '撤回公开实况？',
            desc: `将从后台撤回你本机记录过的 ${ids.length} 条匿名实况。本机打卡与照片不受影响。`,
            confirmText: '撤回',
            danger: true
          });
          if (!ok) return;
          let done = 0;
          for (const id of ids) {
            const r = await revokeSighting(id);
            if (r.ok) done += 1;
          }
          toastOk(`已撤回 ${done}/${ids.length} 条公开实况`);
          break;
        }
        case 'install': {
          if (window.__installPrompt) {
            window.__installPrompt.prompt();
            const choice = await window.__installPrompt.userChoice;
            window.__installPrompt = null;
            $('#installState').textContent =
              choice.outcome === 'accepted' ? '已发起安装' : '已取消';
          } else if (window.matchMedia('(display-mode: standalone)').matches) {
            toastOk('已在独立窗口中运行');
          } else {
            toastWarn('当前浏览器未提供安装入口：iOS 请用 Safari「添加到主屏幕」');
          }
          break;
        }
        case 'clear': {
          const ok = await confirmDialog({
            title: '清除全部数据？',
            desc: '轨迹、追光反馈、缓存都会删除，且无法恢复。',
            confirmText: '确认清除',
            danger: true
          });
          if (ok) {
            await clearAllData();
            toastOk('已清除，正在重新加载');
            setTimeout(() => location.reload(), 800);
          }
          break;
        }
        case 'check-update': {
          const sub = $('#updateSub');
          if (window.Capacitor?.isNativePlatform?.()) {
            try {
              const m = await import('../services/liveupdate.js');
              const r = await m.manualLiveCheck();
              if (sub)
                sub.textContent = r.available
                  ? `发现 v${r.version}（下次启动生效）`
                  : '已是最新版本';
              if (r.available) toastOk(`已下载 v${r.version}，下次启动生效`);
              else toastOk('已是最新版本');
            } catch (err) {
              toastError(`检查更新失败：${err?.message || err}`);
            }
          } else {
            const r = await manualCheck();
            if (sub && r && !r.error)
              sub.textContent = r.available ? `发现新版本 v${r.version}` : '已是最新版本';
          }
          break;
        }
        case 'diagnostics': {
          const summary = summarizeDiagnostics();
          openModal({
            title: '本机运行诊断',
            wide: true,
            body: diagnosticBody(summary),
            actions: [
              {
                label: '复制摘要',
                variant: 'ghost',
                close: false,
                onClick: async () => {
                  const ok = await copyText(diagnosticsReport(summary));
                  if (ok) toastOk('已复制诊断摘要');
                  else toastWarn('复制失败，请手动截图或复制面板内容');
                }
              },
              {
                label: '清空记录',
                variant: 'ghost',
                onClick: () => {
                  clearDiagnostics();
                  const state = $('#diagState');
                  if (state) state.textContent = '暂无事件';
                  toastOk('已清空本机诊断记录');
                }
              },
              { label: '关闭', variant: 'primary' }
            ]
          });
          break;
        }
        case 'reminder-toggle': {
          const on = !prefsStore.get('reminderEnabled');
          if (on) {
            const perm = await requestPermission();
            if (perm !== 'granted') {
              toastWarn(
                perm === 'unsupported'
                  ? '当前环境不支持系统通知'
                  : '通知权限被拒绝，请在系统设置里允许'
              );
              return;
            }
          }
          prefsStore.set({ reminderEnabled: on });
          refreshReminderUI();
          toastOk(on ? '已开启追光提醒' : '已关闭追光提醒');
          break;
        }
        case 'reminder-test': {
          const perm = await requestPermission();
          if (perm !== 'granted') {
            toastWarn('通知权限未开启，无法发送');
            return;
          }
          addReminder({
            title: '晓山青提醒',
            body: '这是一条测试提醒，明早有好窗口时我会这样叫你。',
            fireAt: Date.now() + 1500
          });
          toastOk('约 1.5 秒后发送测试提醒');
          break;
        }
        case 'custom-add': {
          const data = await formDialog({
            title: '添加自定义山峰',
            fields: [
              { name: 'name', label: '山名', required: true, placeholder: '例如：塘朗山' },
              {
                name: 'lat',
                label: '纬度',
                type: 'number',
                required: true,
                placeholder: '22.58',
                step: '0.0001'
              },
              {
                name: 'lon',
                label: '经度',
                type: 'number',
                required: true,
                placeholder: '114.02',
                step: '0.0001'
              },
              { name: 'elevation', label: '海拔（米）', type: 'number', placeholder: '430' },
              {
                name: 'distance',
                label: '单程距离（km，可选）',
                type: 'number',
                step: '0.1',
                placeholder: '8'
              },
              { name: 'hours', label: '预计单程小时', type: 'number', placeholder: '3' },
              {
                name: 'difficulty',
                label: '难度 1-5',
                type: 'number',
                min: 1,
                max: 5,
                placeholder: '3'
              }
            ],
            submitText: '保存'
          });
          if (!data) break;
          try {
            addCustomMountain(data);
            renderCustom();
            bus.emit('data:change', { kind: 'mountain' });
            toastOk('已添加，可在首页选山横排里看到');
          } catch (err) {
            toastError(err.message || '添加失败');
          }
          break;
        }
        case 'custom-nearest': {
          try {
            const pos = await getPosition();
            const near = nearestMountains(pos.lat, pos.lon, 3);
            $('#nearestList').innerHTML = near
              .map(
                (n) =>
                  `<div class="list-row"><span class="list-row__main"><span class="list-row__title">${escapeHtml(
                    n.mountain.name
                  )}</span><span class="list-row__sub">约 ${(n.distance / 1000).toFixed(1)} km</span></span></div>`
              )
              .join('');
            toastOk('已按当前位置排序');
          } catch (err) {
            toastWarn(err.message || '定位失败');
          }
          break;
        }
        case 'offline':
          navigate('offline');
          break;
        case 'import-data': {
          const input = $('#importFile');
          if (input) input.click();
          break;
        }
        default:
          break;
      }
    });

    const installState = $('#installState');
    installState.textContent = window.__installPrompt
      ? '可安装'
      : window.matchMedia('(display-mode: standalone)').matches
        ? '已安装'
        : '不可用';

    const updateState = $('#updateState');
    if (updateState) updateState.textContent = hasDesktopUpdater() ? '桌面自动更新' : 'GitHub 检查';

    const refreshReminderUI = () => {
      const btn = $('#reminderToggle');
      const on = !!prefsStore.get('reminderEnabled');
      if (btn) {
        btn.textContent = on ? '已开启' : '开启';
        btn.className = `btn btn--sm ${on ? 'btn--primary' : 'btn--ghost'}`;
      }
      const desc = $('#reminderDesc');
      if (desc) {
        desc.textContent = !notifySupported()
          ? '当前环境不支持系统通知（桌面版 / 受支持浏览器可用）'
          : on
            ? '已开启：明早有好窗口时提前一晚提醒你（需保持通知权限）'
            : '明早有好窗口时，提前一晚用系统通知提醒你';
      }
      const listHost = $('#remList');
      if (listHost) {
        const items = reminderList();
        listHost.innerHTML = items.length
          ? '<div class="muted" style="font-size:12px;margin-bottom:6px">待发送提醒</div>' +
            items
              .slice(0, 5)
              .map(
                (r) =>
                  `<div class="list-row"><span class="list-row__main"><span class="list-row__title">${escapeHtml(
                    r.title
                  )}</span><span class="list-row__sub">${new Date(
                    r.fireAt
                  ).toLocaleString()}</span></span><button class="btn btn--sm btn--ghost" type="button" data-rem-remove="${r.id}">取消</button></div>`
              )
              .join('')
          : '';
      }
    };

    const renderCustom = () => {
      const host = $('#customList');
      if (!host) return;
      const list = customMountains();
      host.innerHTML = list.length
        ? list
            .map(
              (m) =>
                `<div class="list-row"><span class="list-row__icon">${icon(
                  'mountain',
                  18
                )}</span><span class="list-row__main"><span class="list-row__title">${escapeHtml(
                  m.name
                )} <span class="muted" style="font-weight:400">${m.elevation}m</span></span><span class="list-row__sub">${escapeHtml(
                  m.area
                )} · ${m.lat.toFixed(4)}, ${m.lon.toFixed(
                  4
                )}</span></span><button class="btn btn--sm btn--ghost" type="button" data-custom-remove="${m.id}">删除</button></div>`
            )
            .join('')
        : '<p class="field__hint">还没有自定义山峰。</p>';
    };

    const renderAchievements = async () => {
      const host = $('#achieveList');
      if (!host) return;
      const list = await computeAchievements();
      host.innerHTML = list
        .map(
          (a) =>
            `<div class="setting-row" style="align-items:center">
              <div class="setting-row__main">
                <div class="setting-row__title" style="${a.earned ? '' : 'opacity:.55'}">${a.earned ? '🏅 ' : ''}${escapeHtml(a.title)}</div>
                <div class="setting-row__desc">${escapeHtml(a.desc)} · ${a.value}/${a.goal}</div>
              </div>
              <div class="setting-row__tail muted">${a.earned ? '已达成' : '进行中'}</div>
            </div>`
        )
        .join('');
    };

    const remThreshold = $('#remThreshold');
    if (remThreshold) {
      remThreshold.addEventListener('input', (e) => {
        const v = Number(e.target.value) || 60;
        prefsStore.set({ reminderThreshold: v });
        const val = $('#remThVal');
        if (val) val.textContent = String(v);
      });
    }

    const importFile = $('#importFile');
    if (importFile) {
      importFile.addEventListener('change', async () => {
        const file = importFile.files?.[0];
        importFile.value = '';
        if (!file) return;
        try {
          const text = await file.text();
          const r = await restoreBackup(text);
          toastOk(`已恢复：轨迹 ${r.trails} 条，反馈 ${r.feedback} 条`);
          setTimeout(() => location.reload(), 900);
        } catch (err) {
          toastError(err.message || '导入失败');
        }
      });
    }

    refreshFeedback();
    refreshReminderUI();
    renderCustom();
    renderAchievements();

    // 页面是缓存的：轨迹/打卡/自定义山变化后，下次进来要重算，而不是停在旧数字
    el._refreshSettings = () => {
      refreshFeedback();
      refreshReminderUI();
      renderCustom();
      renderAchievements();
    };
    const offData = bus.on('data:change', el._refreshSettings);
    const off = bus.on('config:change', () => {});
    return () => {
      off();
      offData();
    };
  },

  onShow(section) {
    section?._refreshSettings?.();
  }
};
