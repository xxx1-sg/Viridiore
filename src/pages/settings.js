/** 设置页：数据源、样本、外观、数据管理 */
import { icon, brandMark } from '../core/icons.js';
import { config } from '../config.js';
import { prefsStore, clearAllData, bus } from '../core/store.js';
import { themeManager } from '../core/theme.js';
import { ensureWeather } from '../state.js';
import { qweather } from '../services/qweather.js';
import { feedbackStats, invalidateCalibrationCache } from '../services/calibration.js';
import { buildExportBundle } from '../services/feedback.js';
import { toastOk, toastError, toastWarn } from '../core/toast.js';
import { confirmDialog, formDialog } from '../core/modal.js';
import { download } from '../services/exporter.js';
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
import {
  notifySupported,
  requestPermission,
  reminderList,
  removeReminder,
  addReminder
} from '../services/reminder.js';
import { getPosition } from '../services/geo.js';

function detectPlatform() {
  const ua = navigator.userAgent;
  if (/Electron/i.test(ua)) return 'Windows 桌面版（Electron）';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad/i.test(ua)) return 'iOS';
  if (/Macintosh/i.test(ua)) return 'macOS';
  return '浏览器 / PWA';
}

export default {
  id: 'settings',
  title: '设置',
  icon: 'settings',

  template() {
    const cfg = config.all;
    const hasKey = !!config.get('qweather.key');
    const hasHost = !!config.get('qweather.host');
    const src = config.hasQWeather()
      ? '和风天气（实况 + 预报） + Open-Meteo（高空层结）'
      : hasKey && !hasHost
        ? 'Open-Meteo（和风已填 Key，还差 API Host）'
        : 'Open-Meteo（免费，无需 Key）';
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
          <label class="field" style="margin-bottom:14px">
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
          </label>
          <div class="row" style="gap:8px">
            <button class="btn btn--sm btn--primary" type="button" data-action="test-weather">${icon(
              'activity',
              14
            )} 测试连接</button>
            <button class="btn btn--sm btn--ghost" type="button" data-action="open-qw">申请地址</button>
          </div>
          <p class="field__hint" style="margin-top:12px">
            前端 Key 一定会被扒出来。上线前请在和风控制台设置域名白名单并开启用量告警，
            或把请求转发到你自己的服务端。
          </p>
        </div>
      </section>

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
          <button class="list-row" type="button" data-action="import-data">
            <span class="list-row__icon">${icon('download', 18)}</span>
            <span class="list-row__main"><span class="list-row__title">导入 / 恢复备份</span><span class="list-row__sub">从导出的 JSON 恢复轨迹、反馈、偏好与自定义山峰</span></span>
            <span class="list-row__tail">${icon('chevronRight', 15)}</span>
          </button>
          <input type="file" id="importFile" accept="application/json,.json" hidden />
          <button class="list-row" type="button" data-action="export-data">
            <span class="list-row__icon">${icon('download', 18)}</span>
            <span class="list-row__main"><span class="list-row__title">导出全部数据</span><span class="list-row__sub">轨迹、追光反馈、偏好（JSON）</span></span>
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

    const saveConfig = () => {
      config.set({
        qweather: {
          key: $('#qwKey').value.trim(),
          host: $('#qwHost').value.trim()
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
          if (!config.get('qweather.key')) {
            toastWarn('请先填写 API Key');
            return;
          }
          if (!config.get('qweather.host')) {
            toastWarn('还差 API Host：控制台「项目管理 → 打开项目」里复制专属域名填进来');
            return;
          }
          const btn = action;
          btn.disabled = true;
          btn.innerHTML = '<span class="spinner"></span> 测试中';
          try {
            const LAT = 22.5431;
            const LON = 114.0579;
            const data = await qweather.now(LON, LAT);
            const head = `连接成功：深圳 ${data.now.temp}℃ ${data.now.text}`;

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

    const off = bus.on('config:change', () => {});
    return () => off();
  }
};
