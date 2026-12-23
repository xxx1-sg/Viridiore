/** 单山详情：回答「这座山到底是什么样」 */
import { icon } from '../core/icons.js';
import { allMountains } from '../data/customMountains.js';
import { loadWeather } from '../services/weather.js';
import { calibrationFor } from '../services/calibration.js';
import { rankDays, isWindowPast, relativeDay } from '../services/chase.js';
import { trailRepo } from '../core/store.js';
import { trailheadInfo } from '../data/trailheads.js';
import { setMountain } from '../state.js';
import { navigate } from '../router.js';
import { formatTime, formatDuration } from '../core/format.js';
import { sunTimes } from '../services/sun.js';
import { copyText } from '../services/exporter.js';
import { escapeHtml } from '../core/dom.js';
import { toastOk, toastWarn } from '../core/toast.js';

function queryId() {
  const q = new URLSearchParams((location.hash.split('?')[1] || '').split('#')[0]);
  return q.get('id');
}

export default {
  id: 'mountain',
  title: '山峰详情',
  icon: 'mountain',

  template() {
    return `<div class="mdt-root" id="mdtRoot">
      <div class="loading-inline"><span class="spinner"></span>正在读取这座山…</div>
    </div>`;
  },

  async mount(el) {
    const root = el.querySelector('#mdtRoot');
    let currentId = null;
    let seq = 0;

    const empty = (title, desc) => {
      root.innerHTML = `<div class="empty">
        <div class="empty__title">${escapeHtml(title)}</div>
        <div class="empty__desc">${escapeHtml(desc)}</div>
        <button class="btn btn--sm btn--ghost" type="button" data-action="back" style="margin-top:14px">回到山峰列表</button>
      </div>`;
    };

    const render = ({ mountain, target, history, error }) => {
      const p = target?.probability;
      const route = mountain.route || {};
      const th = trailheadInfo(mountain.id);
      const travel = mountain.travel || {};
      const drive = travel.drive || {};
      const visited = history.length;
      const best = history
        .map((t) => Number(t.stats?.duration))
        .filter((n) => Number.isFinite(n) && n > 0)
        .sort((a, b) => a - b)[0];

      const windowLine = target
        ? `${relativeDay(target.index, target.day)} · ${formatTime(
            sunTimes(
              target.day.dateObj instanceof Date ? target.day.dateObj : new Date(target.day.date),
              mountain.lat,
              mountain.lon
            ).sunrise
          )} 前后`
        : '';

      root.innerHTML = `
        <div class="page-head mdt-head">
          <button class="icon-btn" type="button" data-action="back" aria-label="返回">${icon('chevronRight', 18)}</button>
          <div class="mdt-head__main">
            <h1 class="page-head__title">${escapeHtml(mountain.name)}</h1>
            <p class="page-head__desc">${escapeHtml(mountain.area || '')} · 海拔 ${mountain.elevation} m${
              mountain.custom ? ' · 自定义' : ''
            }</p>
          </div>
          <button class="icon-btn" type="button" data-action="share" aria-label="复制链接">${icon('share', 18)}</button>
        </div>

        <div class="mdt-hero">
          <div class="mdt-hero__sky"></div>
          <div class="mdt-hero__ridge"></div>
          <div class="mdt-hero__body">
            <div class="mdt-hero__name">${escapeHtml(mountain.name)}</div>
            <div class="mdt-hero__meta">${escapeHtml(mountain.tags?.slice(0, 3).join(' / ') || '')}</div>
          </div>
          <div class="mdt-hero__win">
            <b>${Number.isFinite(p) ? `${p}%` : '--'}</b>
            <span>${escapeHtml(target?.verdict || (error ? '取数失败' : '计算中'))}</span>
            <em>${escapeHtml(windowLine || (error ? '天气取不到' : ''))}</em>
          </div>
        </div>

        <div class="mdt-stats">
          <div><b>${route.ascent ?? '--'}</b><span>爬升 m</span></div>
          <div><b>${route.distance ? route.distance : '—'}</b><span>路线 km</span></div>
          <div><b>${route.hours ?? '--'}</b><span>参考 h</span></div>
          <div><b>${mountain.difficulty ?? '--'}</b><span>难度</span></div>
        </div>

        <section class="section">
          <div class="section__head"><div><h2 class="section__title">明天的依据</h2>
            <p class="section__desc">${target ? `共 ${target.factors.length} 项，点开追光看全部` : '取数失败时不做猜测'}</p>
          </div></div>
          <div class="card card--flush mdt-factors">
            ${
              target
                ? target.factors
                    .slice(0, 4)
                    .map(
                      (f) => `<div class="factor ${f.tone}">
                        <span class="factor__sign">${f.tone === 'pro' ? '+' : '−'}</span>
                        <span class="factor__main">
                          <span class="factor__head"><b>${escapeHtml(f.label)}</b><em>${escapeHtml(String(f.value))}</em></span>
                          <span class="factor__detail">${escapeHtml(f.detail)}</span>
                        </span>
                        <span class="factor__delta">${f.delta > 0 ? '+' : ''}${f.delta.toFixed(1)}</span>
                      </div>`
                    )
                    .join('')
                : '<div class="empty__desc" style="padding:16px">天气取数失败，先看路线信息；联网后回来重试。</div>'
            }
          </div>
        </section>

        <section class="section">
          <div class="section__head"><div><h2 class="section__title">怎么去</h2></div></div>
          <div class="card mdt-travel">
            <div class="mdt-line"><span>登山口</span><b>${escapeHtml(travel.trailheads?.[0] || mountain.name)}</b></div>
            <div class="mdt-line"><span>自驾</span><b>${escapeHtml(drive.nav || '导航至登山口')}</b></div>
            <div class="mdt-line"><span>停车</span><b>${escapeHtml(drive.parking || '暂未收录')}</b></div>
            <div class="mdt-line"><span>门票</span><b>${escapeHtml(th.ticket || '暂未收录')}</b></div>
            <div class="mdt-line"><span>水源</span><b>${escapeHtml(th.water || '暂未收录')}</b></div>
            <div class="mdt-line"><span>厕所</span><b>${escapeHtml(th.toilet || '暂未收录')}</b></div>
            <p class="field__hint" style="margin-top:8px">人工整理，仅供参考，出行前请以官方信息为准。</p>
          </div>
        </section>

        <section class="section">
          <div class="section__head"><div><h2 class="section__title">你去过</h2>
            <p class="section__desc">来自本机轨迹，不上传</p>
          </div></div>
          <div class="card mdt-history">
            ${
              visited
                ? `<div class="mdt-line"><span>次数</span><b>${visited} 次</b></div>
                   <div class="mdt-line"><span>最快</span><b>${best ? formatDuration(best) : '--'}</b></div>
                   <div class="mdt-line"><span>最近</span><b>${escapeHtml(history[0].name || '')}</b></div>`
                : '<div class="empty__desc">还没有记录过这座山。上山时点「开始记录」，回来就会出现在这里。</div>'
            }
          </div>
        </section>

        <div class="mdt-actions">
          <button class="btn btn--ghost" type="button" data-action="hike">${icon('footprint', 16)} 开始上山</button>
          <button class="btn btn--primary" type="button" data-action="chase">${icon('sunrise', 16)} 看七天窗口</button>
        </div>
      `;
    };

    const load = async (id) => {
      const mountain = allMountains().find((m) => m.id === id);
      if (!mountain) {
        empty('没有找到这座山', '链接可能已经过期，回到列表重新选一座。');
        return;
      }
      currentId = id;
      const mySeq = ++seq;
      root.innerHTML = `<div class="loading-inline"><span class="spinner"></span>正在读取 ${escapeHtml(
        mountain.name
      )}…</div>`;

      let target = null;
      let wx = null;
      let error = null;
      try {
        const calib = await calibrationFor(id, 'cloudsea');
        wx = await loadWeather({ lat: mountain.lat, lon: mountain.lon, name: mountain.name });
        const ranked = rankDays(wx.daily, 'cloudsea', {
          mountain,
          source: wx.source,
          calibration: calib
        });
        target =
          ranked.all.find((d) => !isWindowPast(d.day, d.index, 'cloudsea', mountain, Date.now())) ||
          ranked.all[0];
      } catch (err) {
        error = err;
      }

      let history = [];
      try {
        const all = await trailRepo.list();
        history = all.filter((t) => String(t.name || '').includes(mountain.name));
      } catch {
        /* 历史读不到不影响页面 */
      }

      if (mySeq !== seq) return;
      render({ mountain, target, history, error });
    };

    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'back') {
        navigate('mountains');
        return;
      }
      if (action === 'share') {
        const url = `${location.origin}${location.pathname}#/mountain?id=${encodeURIComponent(currentId || '')}`;
        copyText(url)
          .then(() => toastOk('链接已复制'))
          .catch(() => toastWarn('复制失败'));
        return;
      }
      if (!currentId) return;
      if (action === 'chase') {
        setMountain(currentId);
        navigate(`chase?m=${encodeURIComponent(currentId)}`);
      }
      if (action === 'hike') {
        setMountain(currentId);
        navigate('hike');
      }
    });

    el._showMountain = (id) => load(id);

    const id = queryId();
    if (!id) empty('没有指定山峰', '从山峰列表点一座进来。');
    else await load(id);
  },

  onShow(section, ctx) {
    const params = new URLSearchParams(ctx?.query || '');
    const id = params.get('id');
    if (id) section._showMountain?.(id);
  }
};