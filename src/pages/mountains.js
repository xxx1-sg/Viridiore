/** 山峰：全部山峰的概率榜单，回答「这周末去哪座山」 */
import { icon } from '../core/icons.js';
import { rankAcrossMountains } from '../services/mountainRank.js';
import { relativeDay } from '../services/chase.js';
import { CanvasMap, resolveTileProvider } from '../components/mapview.js';
import { config } from '../config.js';
import { navigate } from '../router.js';
import { escapeHtml } from '../core/dom.js';
import { toastWarn } from '../core/toast.js';

const MODES = [
  { key: 'cloudsea', name: '云海' },
  { key: 'sunrise', name: '日出' },
  { key: 'stars', name: '星空' }
];

const MODE_NAME = Object.fromEntries(MODES.map((m) => [m.key, m.name]));

function dateLabel(row) {
  if (!row?.date) return '';
  return `${relativeDay(row.index, { dateObj: new Date(row.date) })}（${String(row.date).slice(5)}）`;
}

export default {
  id: 'mountains',
  title: '山峰',
  icon: 'mountain',

  template() {
    return `
      <div class="page-head">
        <div>
          <h1 class="page-head__title">山峰</h1>
          <p class="page-head__desc">全部山峰，按当天概率排序 · 点一座看它本身</p>
        </div>
        <div class="page-head__actions">
          <button class="icon-btn" type="button" data-action="refresh" title="刷新">${icon('refresh', 19)}</button>
        </div>
      </div>

      <label class="mt-search" for="mtSearch">
        ${icon('search', 16)}
        <input id="mtSearch" type="search" placeholder="搜山名、标签，或「2 小时」" autocomplete="off" />
      </label>

      <div class="segmented" id="mtModes" style="margin:14px 0 6px">
        ${MODES.map(
          (m, i) => `<button type="button" data-mode="${m.key}" class="${i === 0 ? 'is-active' : ''}">${m.name}</button>`
        ).join('')}
      </div>

      <div class="segmented segmented--sm" id="mtView" style="margin:6px 0 4px">
        <button type="button" data-view="list" class="is-active">榜单</button>
        <button type="button" data-view="map">地图</button>
      </div>

      <div class="mt-cap">
        <b id="mtCapTitle">正在计算…</b>
        <span id="mtCapSub">按概率排序</span>
      </div>

      <div id="mtList" class="mt-list">
        <div class="loading-inline"><span class="spinner"></span>正在取各山头的预报…</div>
      </div>

      <div class="mt-map" id="mtMap" hidden>
        <canvas id="mtCanvas"></canvas>
        <div class="mt-map__tools">
          <button class="map-tool" type="button" data-map-fit title="适配全部山峰">${icon('expand', 16)}</button>
          <button class="map-tool" type="button" data-map-in title="放大">${icon('plus', 16)}</button>
          <button class="map-tool" type="button" data-map-out title="缩小">${icon('minus', 16)}</button>
        </div>
        <div class="mt-map__legend">
          <span><i style="background:#e5a457"></i>≥12%</span>
          <span><i style="background:#d98a38"></i>6–11%</span>
          <span><i style="background:#7d8f83"></i>&lt;6%</span>
        </div>
      </div>

      <p class="footnote" id="mtFoot">概率是「那天看到${MODE_NAME.cloudsea}」的机会，不是评分；点一行进入详情。</p>
    `;
  },

  async mount(el) {
    const $ = (s) => el.querySelector(s);
    let mode = 'cloudsea';
    let rows = [];
    let keyword = '';
    let loadSeq = 0;
    let view = 'list';
    let map = null;
    let fitted = false;
    let lastList = [];

    const filtered = () => {
      const kw = keyword.trim().toLowerCase();
      if (!kw) return rows;
      return rows.filter((r) => {
        const m = r.mountain;
        const hay = `${m.name} ${m.area} ${(m.tags || []).join(' ')} 难度${m.difficulty}`.toLowerCase();
        return hay.includes(kw);
      });
    };

    const probColor = (p) => (p >= 12 ? '#e5a457' : p >= 6 ? '#d98a38' : '#7d8f83');

    const ensureMap = () => {
      if (map) return map;
      const canvas = $('#mtCanvas');
      if (!canvas) return null;
      map = new CanvasMap(canvas, {
        tile: resolveTileProvider(config.get('map.provider', 'amap')),
        onMarkerClick: (marker) => navigate(`mountain?id=${encodeURIComponent(marker.id)}`),
        onTileError: () => toastWarn('底图加载失败，已显示地形背景')
      });
      return map;
    };

    const fitMap = () => {
      if (!map) return;
      const pts = lastList.map((r) => ({ lat: r.mountain.lat, lon: r.mountain.lon }));
      if (pts.length) map.fitBounds(pts, 46, 13);
    };

    const renderMap = () => {
      if (view !== 'map') return;
      const instance = ensureMap();
      if (!instance) return;
      instance.setMarkers(
        lastList.map((r) => ({
          id: r.mountain.id,
          lat: r.mountain.lat,
          lon: r.mountain.lon,
          kind: 'peak',
          label: `${r.mountain.name} ${r.probability}%`,
          color: probColor(Number(r.probability))
        }))
      );
      if (!fitted) {
        fitMap();
        fitted = true;
      }
    };

    const setView = (next) => {
      view = next;
      const listHost = $('#mtList');
      const mapHost = $('#mtMap');
      const capHost = $('#mtCapTitle')?.parentElement;
      if (listHost) listHost.hidden = next !== 'list';
      if (capHost) capHost.hidden = next !== 'list';
      if (mapHost) mapHost.hidden = next !== 'map';
      el.querySelectorAll('[data-view]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.view === next)
      );
      if (next === 'map') {
        // 从 display:none 切到可见后，Canvas 需要一次尺寸校准
        requestAnimationFrame(() => {
          map?.resize();
          renderMap();
        });
      }
    };

    const render = () => {
      const host = $('#mtList');
      if (!host) return;
      const title = $('#mtCapTitle');
      const foot = $('#mtFoot');

      if (!rows.length) {
        host.innerHTML = `<div class="empty">
          <div class="empty__title">暂时算不出来</div>
          <div class="empty__desc">天气数据未就绪，点右上角重试</div>
        </div>`;
        if (title) title.textContent = '没有数据';
        return;
      }

      const list = filtered();
      lastList = list;

      const first = list[0];
      if (title) {
        title.textContent = first?.date ? dateLabel(first) : `${MODE_NAME[mode]} · 全部山峰`;
      }
      const sub = $('#mtCapSub');
      if (sub) sub.textContent = `${list.length} 座 · 按概率`;

      if (!list.length) {
        host.innerHTML = `<div class="empty">
          <div class="empty__title">没有找到「${escapeHtml(keyword.trim())}」</div>
          <div class="empty__desc">试试山名、标签，或更短的关键词</div>
        </div>`;
        return;
      }

      host.innerHTML = list
        .map((r, i) => {
          const m = r.mountain;
          const low = Number(r.probability) < 10 ? ' is-low' : '';
          return `<button class="mt-row" type="button" data-pick="${escapeHtml(m.id)}">
            <span class="mt-row__no">${i + 1}</span>
            <span class="mt-row__main">
              <span class="mt-row__name">${escapeHtml(m.name)}<i>${m.elevation} m</i></span>
              <span class="mt-row__meta">${escapeHtml(m.area || '')} · 难度 ${m.difficulty}/5 · ${escapeHtml(
                (m.tags || []).slice(0, 2).join(' / ')
              )}</span>
            </span>
            <span class="mt-row__score">
              <b class="${low}">${r.probability}%</b>
              <span>${escapeHtml(r.verdict || '')}</span>
            </span>
          </button>`;
        })
        .join('');

      if (foot) {
        foot.textContent = `概率是「那天看到${MODE_NAME[mode]}」的机会，不是评分；点一行进入详情。`;
      }

      if (view === 'map') renderMap();
    };

    const load = async (force = false) => {
      const seq = ++loadSeq;
      const host = $('#mtList');
      if (host) {
        host.innerHTML = `<div class="loading-inline"><span class="spinner"></span>正在取各山头的预报…</div>`;
      }
      try {
        const result = await rankAcrossMountains({ mode, force });
        if (seq !== loadSeq) return;
        rows = result.filter((r) => Number.isFinite(r.probability));
        render();
      } catch (err) {
        if (seq !== loadSeq) return;
        rows = [];
        render();
        toastWarn(err.message || '取数失败');
      }
    };

    el.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('[data-view]');
      if (viewBtn) {
        setView(viewBtn.dataset.view);
        return;
      }
      if (e.target.closest('[data-map-fit]')) {
        fitMap();
        return;
      }
      if (e.target.closest('[data-map-in]')) {
        map?.setView({ zoom: (map.view?.zoom || 12) + 1 });
        return;
      }
      if (e.target.closest('[data-map-out]')) {
        map?.setView({ zoom: (map.view?.zoom || 12) - 1 });
        return;
      }

      const modeBtn = e.target.closest('[data-mode]');
      if (modeBtn) {
        mode = modeBtn.dataset.mode;
        el.querySelectorAll('[data-mode]').forEach((b) =>
          b.classList.toggle('is-active', b === modeBtn)
        );
        rows = [];
        load(false);
        return;
      }
      if (e.target.closest('[data-action="refresh"]')) {
        load(true);
        return;
      }
      const pick = e.target.closest('[data-pick]');
      if (pick) navigate(`mountain?id=${encodeURIComponent(pick.dataset.pick)}`);
    });

    const search = $('#mtSearch');
    search?.addEventListener('input', () => {
      keyword = search.value;
      render();
    });

    el._refreshMountains = () => {
      if (!rows.length) load(false);
      else render();
    };

    await load(false);

    return () => {
      map?.destroy();
      map = null;
    };
  },

  onShow(section) {
    section?._refreshMountains?.();
  }
};